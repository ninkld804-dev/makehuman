/**
 * Installation and removal of catalog add-ons, and what a project has. A Godot add-on downloads and unpacks from its
 * checked archive into a staging folder inside the project and gains the files of its catalog overlay folders, or, when
 * WASD Engine wrote it, consists of those files alone; then,
 * holding the record's lock, the installer checks the project again, moves the folder into `res://addons/<folder>/`,
 * enables it in `project.godot` the way the editor's plugin switch does, a setting of `[importer_defaults]` by adding
 * its entries to the project's own Dictionary and any other setting whole, writes its license into the project's
 * notices, records it in `.wasdengine/addons.json`, and keeps the settings it wrote, with the project's own values that
 * they replaced, in `.wasdengine/addon-settings.json`; a note of the result names each replaced value. An installation
 * over another recorded version first takes out what that version wrote, also settings that the catalog's version no
 * longer sets, and replaces a newer version than the catalog's only with `replace`. Afterwards the installer imports
 * the project so the add-on's errors show at once; an import that fails or is stopped leaves the add-on in place and
 * becomes a note of the result. Several add-ons that one call names install one after another, each undone alone when
 * it fails, with one import after the last; one whose undo fails too ends the call without the import. Installing the
 * version that the project has, with its folder in place, only puts back what `project.godot` lost of the add-on, and
 * rewrites no value that the project holds. `project.godot` and the notices are read and written at the moment each changes, and a step
 * that fails puts back only what the change itself did, keeping what others changed meanwhile; what it cannot put
 * back, it names. A removal scans the project for files that use the add-on first, then, holding the record's lock,
 * takes out only paths in the add-on's own folder in the same way, gives each setting that still holds the add-on's
 * value the project's own value, and names each one that the project changed since, which keeps the project's value.
 * Every folder that a removal or a replacement takes out moves to a new
 * backup folder of the add-on, `.wasdengine/backups/<id>/<time>/`, and stays there. Every change stays inside the
 * project, whatever symbolic links lie on its way (`paths.ts`). A Blender extension unpacks once into the shared add-on
 * store, or is copied there from its catalog files when WASD Engine wrote it, and every Blender worker enables it by id;
 * its asset pack, if it has one, unpacks into the asset folder beside the store; its project keeps only the record.
 * Their archives then leave the cache. The store's index names setup scripts by their copies in the store, never by a
 * catalog file, which a worker's Python cannot read inside the Desktop app's `app.asar`. An add-on that the user turned
 * off in the Add-ons dialog is left out of searches and refused by installations, and the store's index marks it, so
 * workers refuse to enable it; a removal still takes it out of a project.
 * @module @deepseek-ai/dsh-game-addons/src/manager
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { cachedArchive, readArchiveFile, unpackFolder, type ArchiveDownloads, type LocalArchive } from './archive.ts'
import { searchCatalog, type CatalogQuery, type GameAddonCatalog } from './catalog.ts'
import { batchFailure, GameAddonError } from './errors.ts'
import { standardLicenseText } from './licenses.ts'
import { NOTICES_FILE, noticeSection, readNotice, removeNotice, writeNotice } from './notices.ts'
import { projectEntry, projectFolder, readProjectText } from './paths.ts'
import { PROJECT_ROOT_SKIPPED, rebaseProjectPaths } from './project-root.ts'
import { dictionaryEntries, dictionaryLiteral, ProjectFile, revertEdit, type DictionaryEntry } from './project-file.ts'
import { lockRecord, readRecord, RECORD_FILE, SETTINGS_FILE, STATE_DIR, UNRECORDED_SETTINGS, type HeldRecord, type InstalledSetting } from './record.ts'
import type {
  GameAddon,
  GameAddonBatchInstallResult,
  GameAddonBatchOutcome,
  GameAddonInstallResult,
  GameAddonPresence,
  GameAddonRemoveResult,
  GameAddonView,
  GodotProjectSetting,
  InstalledGameAddon,
} from './types.ts'

/** Most import problems or references a result lists. */
export const LISTED_ISSUES = 20

/** File names of a license inside an add-on folder, compared without case. */
const LICENSE_NAMES = /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/iu

/** Project files that can name an add-on's folder or its autoloads. */
const REFERENCE_FILES = /\.(?:tscn|tres|gd|gdshader|gdshaderinc|cfg|import|json|cs)$/iu

/** Folders the reference scan skips. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['.godot', '.git', STATE_DIR, 'node_modules', '.import'])

/** Most files the reference scan reads. */
const REFERENCE_SCAN_FILES = 5000

/** Marker file of an add-on in the Blender store, naming the archive it came from. */
export const STORE_MARKER = '.wasd-addon.json'

/** Index of the catalog's Blender add-ons in the store, which Blender workers read to enable an add-on by id. */
export const STORE_INDEX = 'catalog.json'

/**
 * Folder of the store that holds a copy of each Blender add-on's setup script, in a folder per add-on id, which the
 * index names. Blender skips folders whose names start with `.` when it lists the modules of an extensions repository.
 */
export const STORE_SETUP_DIR = '.wasd-setup'

/**
 * Project-relative folder that keeps, in a folder per add-on id, one folder per removal or replacement with what it
 * took out of the project.
 */
export const BACKUPS_DIR = `${STATE_DIR}/backups`

/** Content of the `.gitignore` in {@link BACKUPS_DIR}, which keeps the backups out of version control. */
const BACKUPS_IGNORE = '*\n'

/** One edit of `project.godot`: its text before and after. */
interface ProjectEdit {
  readonly before: string
  readonly after: string
}

/** An entry that a change takes out of the project. */
interface TakenEntry {
  /** Project-relative path it had, with `/` separators. */
  readonly path: string
  /** Its current location. */
  readonly location: string
}

/** A folder of one installation in the project's staging folder, which other installations may share. */
interface StagingFolder {
  /** The project's staging folder, `.wasdengine/staging`. */
  readonly root: string
  /** This installation's folder inside it. */
  readonly dir: string
}

/** A Godot add-on unpacked into its installation's staging folder, ready to take its place. */
interface StagedAddon extends StagingFolder {
  /** The unpacked add-on folder inside {@link StagingFolder.dir}. */
  readonly folder: string
  /** The license text for the add-on's notice. */
  readonly licenseText: string | undefined
}

/** What the locked step of an installation recorded. */
interface CommittedInstall {
  /** The add-on as the record lists it. */
  readonly addon: InstalledGameAddon
  /** Whether the project already had the catalog's version in place. */
  readonly unchanged: boolean
  /** Notes about the step, such as where a replaced folder is kept. */
  readonly notes: readonly string[]
}

/** What the locked step of a removal took out. */
interface CommittedRemoval {
  /** Project-relative paths that were taken out. */
  readonly removed: string[]
  /** Project-relative backup folder that keeps them; absent when nothing was taken out. */
  readonly backup?: string
  /** The settings that keep values the project gave them since the installation; absent when there are none. */
  readonly kept?: readonly string[]
}

/** One Blender add-on in the store index that workers read. */
interface StoreIndexEntry {
  readonly module: string
  readonly kind: string
  readonly version: string
  /** Absolute path of the store's copy of the setup script. */
  readonly setup?: string
  /** Absolute folder of the asset pack. */
  readonly assets?: string
  /** False for an add-on that the user turned off; absent otherwise. */
  readonly allowed?: false
  /** The refusal that workers raise for an add-on that is off. */
  readonly message?: string
}

/** Problems that one import of a project reported. */
export interface ImportReport {
  /** Error and warning lines, at most {@link LISTED_ISSUES}. */
  readonly issues: readonly string[]
}

/** What the manager needs from the Host. */
export interface GameAddonManagerOptions {
  /** The loaded catalog. */
  readonly catalog: GameAddonCatalog
  /** Archive cache and fetch. */
  readonly downloads: ArchiveDownloads
  /** Absolute folder of the Blender add-on store. */
  readonly blenderStore: string
  /** Absolute folder that holds the asset packs of Blender add-ons, in a folder per add-on id. */
  readonly assetsDir: string
  /**
   * Import a Godot project with the editor's import step, which also loads its enabled editor plugins.
   * @param projectDir - absolute project folder.
   * @param signal - cancellation.
   * @returns the problems it reported, or undefined when no Godot runtime is installed.
   * @throws when the import cannot run, such as with too little free memory, or was stopped; an installation, whose
   *   add-ons are in place by then, reports it in a note.
   */
  readonly importProject: (projectDir: string, signal: AbortSignal) => Promise<ImportReport | undefined>
  /** Current time. */
  readonly now: () => Date
  /**
   * Called after a project's add-ons changed, so their guides can be listed again.
   * @param projectDir - absolute project folder.
   */
  readonly changed: (projectDir: string) => void
  /**
   * Whether agents may use an add-on, read at every call.
   * @param id - catalog id.
   * @returns false for an add-on that the user turned off in the Add-ons dialog.
   */
  readonly allowed: (id: string) => boolean
}

/** A Blender add-on whose store folders {@link GameAddonManager.refreshStore} could not bring up to the catalog. */
export interface StoreRefreshFailure {
  /** The catalog entry, whose folders keep what they held. */
  readonly addon: GameAddon
  /** Why, such as a download that failed. */
  readonly error: unknown
}

/** Options of one installation. */
export interface InstallOptions {
  /**
   * Replace an add-on folder that is in the project without a record, such as one copied in by hand, and a newer
   * version of the add-on than the catalog's.
   */
  readonly replace?: boolean
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/** Remove a folder when it is empty; a missing or non-empty folder stays as it is. */
async function removeEmpty(path: string): Promise<void> {
  try {
    await rmdir(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error
  }
}

/** Remove a folder's empty subfolders, deepest first, and then the folder when it is empty; no file is deleted. */
async function removeEmptyFolders(path: string): Promise<void> {
  let entries
  try {
    entries = await readdir(path, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return
    throw error
  }
  for (const entry of entries) {
    if (entry.isDirectory()) await removeEmptyFolders(join(path, entry.name))
  }
  await removeEmpty(path)
}

/** What a store folder is filled from: the SHA-256 that its marker records, and the step that writes its files. */
interface StoreSource {
  readonly sha256: string
  /** Write the files into `staging`, a folder that does not exist yet; returns their paths, `/`-separated. */
  readonly write: (staging: string) => Promise<string[]>
  /** Runs once the store folder holds the files. */
  readonly placed?: () => Promise<void>
}

/** One store folder of a Blender add-on: the extension's or its asset pack's. */
interface StorePart {
  /** Absolute folder. */
  readonly folder: string
  /** The catalog's content of the folder; reading it downloads nothing. */
  readonly source: () => Promise<StoreSource>
  /** Throws when the written files cannot be the add-on. */
  readonly check: (files: readonly string[]) => void
}

/**
 * The files that an installation copies from one of a Godot entry's overlay folders: every regular file but Finder
 * metadata.
 * @param folder - absolute overlay folder.
 * @returns the files' paths relative to `folder`, `/`-separated, in code unit order.
 */
export async function overlayFiles(folder: string): Promise<string[]> {
  return (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name !== '.DS_Store')
    .map(entry => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/** The files of a catalog folder without Finder metadata and Python bytecode, `/`-separated and sorted. */
async function catalogFiles(folder: string): Promise<string[]> {
  return (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name !== '.DS_Store' && !entry.parentPath.split(sep).includes('__pycache__'))
    .map(entry => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/**
 * Files of a catalog folder as the source of a store folder: its SHA-256 covers every file's path and bytes, so the
 * store copy is replaced whenever a file changes.
 * @param folder - absolute catalog folder.
 * @param files - the files to copy, relative to `folder`, `/`-separated and sorted.
 * @returns the source.
 */
async function catalogFilesSource(folder: string, files: readonly string[]): Promise<StoreSource> {
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(`${file}\0`)
    hash.update(await readFile(join(folder, ...file.split('/'))))
    hash.update('\0')
  }
  return {
    sha256: hash.digest('hex'),
    write: async (staging) => {
      for (const file of files) {
        const target = join(staging, ...file.split('/'))
        await mkdir(dirname(target), { recursive: true })
        await copyFile(join(folder, ...file.split('/')), target, constants.COPYFILE_EXCL)
      }
      return [...files]
    },
  }
}

/**
 * The SHA-256 that a shared folder's marker names; undefined for a missing or damaged marker, such as one a crash cut
 * short, whose folder is then filled again rather than blocking every installation.
 * @param text - the marker's text, or undefined when there is none.
 * @returns the digest, or undefined.
 */
function markedSha256(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (_damaged) {
    // SyntaxError: a damaged marker names no content.
    return undefined
  }
  const sha256 = typeof parsed === 'object' && parsed !== null && 'sha256' in parsed ? parsed.sha256 : undefined
  return typeof sha256 === 'string' ? sha256 : undefined
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

/** The `version` of a `plugin.cfg`, if it names one. */
function pluginVersion(text: string): string | undefined {
  const match = /^\s*version\s*=\s*"((?:[^"\\]|\\.)*)"/mu.exec(text)
  return match?.[1]
}

/** The project-relative folder of a Godot add-on, with `/` separators. */
function addonFolder(addon: GameAddon): string {
  return `addons/${(addon.godot as NonNullable<GameAddon['godot']>).addonDir}`
}

/** The distinct paths of a list that no other path of the list contains. */
function outermost(paths: readonly string[]): string[] {
  const distinct = [...new Set(paths)]
  return distinct.filter(path => !distinct.some(other => path.startsWith(`${other}/`)))
}

/** A location inside the project as a project-relative path with `/` separators. */
function projectRelative(root: string, location: string): string {
  return relative(root, location).split(sep).join('/')
}

/** A setting that an installation wrote, with the project's own value that the add-on's replaced. */
interface WrittenSetting extends GodotProjectSetting {
  /** The project's own value, which the add-on's replaced; absent when the project had no such key. */
  readonly before?: string
}

/** What a reinstallation at the same version did to `project.godot`. */
interface Repair {
  /** The entries it wrote again because the file had lost them, as `[section] key`. */
  readonly restored: readonly string[]
  /** The settings that keep a value of the project's that differs from the add-on's, as `[section] key`. */
  readonly kept: readonly string[]
}

/**
 * The sections whose Dictionary values hold options that the project and add-ons set one by one: `[importer_defaults]`,
 * which holds the import options of each importer. A setting there adds its entries to the project's own Dictionary,
 * and a removal takes out only those entries. Every other value, such as an input action's `deadzone` and `events` or a
 * shader global's `type` and `value`, is one value, which a setting writes, keeps, and takes out whole.
 */
const ENTRY_SECTIONS: ReadonlySet<string> = new Set(['importer_defaults'])

/**
 * The entries that a setting adds to the project's own Dictionary.
 * @param setting - the add-on's setting.
 * @returns the entries of a Dictionary value in one of the {@link ENTRY_SECTIONS}; undefined for a value that the
 *   setting writes whole.
 */
function addedEntries(setting: GodotProjectSetting): DictionaryEntry[] | undefined {
  return ENTRY_SECTIONS.has(setting.section) ? dictionaryEntries(setting.value) : undefined
}

/** A value as the installer writes it: a Dictionary with one entry a line, as Godot writes one, and any other value as it is. */
function writtenValue(value: string): string {
  const entries = dictionaryEntries(value)
  return entries === undefined ? value : dictionaryLiteral(entries)
}

/** Whether two value texts are the same value, as Godot writes them again with other spacing. */
function sameValue(left: string, right: string): boolean {
  return left.trim() === right.trim()
}

/** Whether two Dictionaries hold the same entries in the same order. */
function sameEntries(left: readonly DictionaryEntry[], right: readonly DictionaryEntry[]): boolean {
  return left.length === right.length
    && left.every((entry, index) => entry.key === right[index]?.key && sameValue(entry.value, right[index].value))
}

/** Whether two values of a setting are the same value: Dictionaries with the same entries in any order, or the same text. */
function sameSetting(left: string, right: string): boolean {
  const ours = dictionaryEntries(left)
  const theirs = dictionaryEntries(right)
  if (ours === undefined || theirs === undefined) return sameValue(left, right)
  return ours.length === theirs.length
    && ours.every(entry => theirs.some(other => other.key === entry.key && sameValue(other.value, entry.value)))
}

/** A setting's name in notes: `[section] key`. */
function settingName(setting: GodotProjectSetting): string {
  return `[${setting.section}] ${setting.key}`
}

/**
 * What an add-on's settings set, as ids that others' settings share: each setting, or each entry that a setting adds
 * to a Dictionary of the {@link ENTRY_SECTIONS}.
 * @param settings - the add-on's settings.
 * @returns the ids.
 */
function settingIds(settings: readonly GodotProjectSetting[]): string[] {
  return settings.flatMap((setting) => {
    const entries = addedEntries(setting)
    const id = `${setting.section}\n${setting.key}`
    return entries === undefined ? [id] : entries.map(entry => `${id}\n${entry.key}`)
  })
}

/**
 * The settings that an add-on's installation in a project wrote, with the project's own values that they replaced: as
 * the settings file records them, or, for a file of WASD Engine 0.2.4 or earlier, which records no values, the settings
 * of the installed version from {@link UNRECORDED_SETTINGS}, else, for the catalog's version, the catalog entry's, with
 * the values that the file remembers. Every later installation records its settings, so an installation of another
 * version that the file has none of wrote none.
 * @param addon - the catalog entry.
 * @param installed - the record's entry, or undefined for a copy without a record, which counts as the catalog's version.
 * @param stored - what the settings file holds for the add-on.
 * @returns the settings in the order the installation wrote them.
 */
function writtenSettings(
  addon: GameAddon,
  installed: InstalledGameAddon | undefined,
  stored: readonly InstalledSetting[] | undefined,
): WrittenSetting[] {
  const recorded = (stored ?? []).flatMap(entry => entry.value === undefined
    ? []
    : [{ section: entry.section, key: entry.key, value: entry.value, ...entry.before === undefined ? {} : { before: entry.before } }])
  if (stored !== undefined && recorded.length === stored.length) return recorded
  const version = installed?.version ?? addon.version
  const settings = UNRECORDED_SETTINGS.get(addon.id)?.get(version) ?? (version === addon.version ? addon.godot?.settings ?? [] : [])
  return settings.map((setting) => {
    const before = stored?.find(entry => entry.section === setting.section && entry.key === setting.key)?.before
    return { ...setting, ...before === undefined ? {} : { before } }
  })
}

/**
 * Take an installation's settings out of `project.godot`. A setting that still holds the value the installation wrote
 * gets back the project's own value, or goes when the project had none. In the {@link ENTRY_SECTIONS}, each entry that
 * the installation added does so on its own, and the setting, once no entry is left, goes when the project had no such
 * key and gets back the project's value when that was no Dictionary. A setting or entry that another add-on in the
 * project sets keeps its value, and so does one that the project changed since, whose setting the result names.
 * @param project - `project.godot`.
 * @param written - what the installation wrote.
 * @param shared - ids of what other add-ons' settings set, from {@link settingIds}.
 * @returns the settings that keep values the project gave them since the installation, as `[section] key`.
 */
function takeOutSettings(project: ProjectFile, written: readonly WrittenSetting[], shared: ReadonlySet<string>): string[] {
  const kept: string[] = []
  for (const setting of written) {
    const id = `${setting.section}\n${setting.key}`
    const { before } = setting
    const current = project.get(setting.section, setting.key)
    if (current === undefined || shared.has(id)) continue
    const wanted = addedEntries(setting)
    const existing = dictionaryEntries(current)
    if (wanted === undefined || existing === undefined) {
      if (!sameSetting(current, setting.value)) kept.push(settingName(setting))
      else if (before === undefined) project.remove(setting.section, setting.key)
      else project.set(setting.section, setting.key, before)
      continue
    }
    const earlier = before === undefined ? [] : dictionaryEntries(before)
    const entries = [...existing]
    let changed = false
    for (const own of wanted) {
      const at = entries.findIndex(entry => entry.key === own.key)
      const held = entries[at]
      if (held === undefined || shared.has(`${id}\n${own.key}`)) continue
      if (!sameValue(held.value, own.value)) {
        changed = true
        continue
      }
      const previous = earlier?.find(entry => entry.key === own.key)
      if (previous === undefined) entries.splice(at, 1)
      else entries[at] = previous
    }
    if (changed) kept.push(settingName(setting))
    if (entries.length > 0) {
      if (!sameEntries(existing, entries)) project.set(setting.section, setting.key, dictionaryLiteral(entries))
    } else if (before === undefined) {
      project.remove(setting.section, setting.key)
    } else {
      project.set(setting.section, setting.key, earlier === undefined ? before : dictionaryLiteral(entries))
    }
  }
  return kept
}

/**
 * Write an add-on's settings into `project.godot`. A setting of the {@link ENTRY_SECTIONS} adds its entries to the
 * project's own Dictionary, replacing only entries of the same key; any other setting, and one whose project value is
 * no Dictionary, takes the add-on's value whole.
 * @param project - `project.godot`.
 * @param settings - the add-on's settings.
 */
function putInSettings(project: ProjectFile, settings: readonly GodotProjectSetting[]): void {
  for (const setting of settings) {
    const wanted = addedEntries(setting)
    const current = project.get(setting.section, setting.key)
    const existing = current === undefined ? [] : dictionaryEntries(current)
    if (wanted === undefined || existing === undefined) {
      if (current !== undefined && sameSetting(current, setting.value)) continue
      project.set(setting.section, setting.key, writtenValue(setting.value))
      continue
    }
    const merged = existing.map(entry => wanted.find(own => own.key === entry.key) ?? entry)
    for (const own of wanted) if (!existing.some(entry => entry.key === own.key)) merged.push(own)
    if (current === undefined || !sameEntries(existing, merged)) project.set(setting.section, setting.key, dictionaryLiteral(merged))
  }
}

/**
 * Move a project's settings from what an earlier installation of an add-on wrote to the add-on's settings now, as taking
 * the earlier installation's settings out and writing the add-on's would, while a setting whose value ends the same
 * keeps its place and text; a setting that another add-on in the project also sets keeps its value when the add-on no
 * longer sets it. The project's own value of each setting is what it holds without the values of the earlier
 * installation and of the other add-ons: the value remembered for a setting that still holds an add-on's value, and the
 * value the project gave a setting since.
 * @param project - `project.godot`.
 * @param written - what the earlier installation wrote; empty when the project does not have the add-on.
 * @param settings - the add-on's settings.
 * @param others - what the installations of the other add-ons in the project wrote.
 * @returns the add-on's settings with the project's own values, to record.
 */
function replaceSettings(
  project: ProjectFile,
  written: readonly WrittenSetting[],
  settings: readonly GodotProjectSetting[],
  others: readonly WrittenSetting[],
): WrittenSetting[] {
  const own = new ProjectFile(project.toString())
  takeOutSettings(own, [...written, ...others], new Set())
  const recorded = settings.map((setting) => {
    const before = own.get(setting.section, setting.key)
    return { ...setting, ...before === undefined ? {} : { before } }
  })
  const next = new ProjectFile(project.toString())
  takeOutSettings(next, written, new Set(settingIds(others)))
  putInSettings(next, settings)
  for (const { section, key } of [...written, ...settings]) {
    const value = next.get(section, key)
    const current = project.get(section, key)
    if (value === undefined) project.remove(section, key)
    else if (current === undefined || !sameSetting(current, value)) project.set(section, key, value)
  }
  return recorded
}

/**
 * Put back what `project.godot` lost of an add-on's settings: a key that is absent, and the entries that a Dictionary
 * of the {@link ENTRY_SECTIONS} lacks. A value that the project holds stays, also one that differs from the add-on's.
 * @param project - `project.godot`.
 * @param settings - the add-on's settings.
 * @returns the settings written again, and those that keep a value of the project's that differs from the add-on's.
 */
function repairSettings(project: ProjectFile, settings: readonly GodotProjectSetting[]): Repair {
  const restored: string[] = []
  const kept: string[] = []
  for (const setting of settings) {
    const current = project.get(setting.section, setting.key)
    if (current === undefined) {
      project.set(setting.section, setting.key, writtenValue(setting.value))
      restored.push(settingName(setting))
      continue
    }
    const wanted = addedEntries(setting)
    const existing = dictionaryEntries(current)
    if (wanted === undefined || existing === undefined) {
      if (!sameSetting(current, setting.value)) kept.push(settingName(setting))
      continue
    }
    const lost = wanted.filter(own => !existing.some(entry => entry.key === own.key))
    if (lost.length > 0) {
      project.set(setting.section, setting.key, dictionaryLiteral([...existing, ...lost]))
      restored.push(settingName(setting))
    }
    const differs = wanted.some(own => existing.some(entry => entry.key === own.key && !sameValue(entry.value, own.value)))
    if (differs) kept.push(settingName(setting))
  }
  return { restored, kept }
}

/**
 * The notes of a reinstallation at the same version, for the model.
 * @param repair - what it did to `project.godot`.
 * @returns a note naming the entries it wrote again, and one naming the settings whose differing values it kept.
 */
function repairNotes(repair: Repair): string[] {
  return [
    ...repair.restored.length === 0 ? [] : [`project.godot had lost these entries of the add-on, which were written again: ${repair.restored.join(', ')}.`],
    ...repair.kept.length === 0 ? [] : [`These project.godot settings keep the project's own values, which differ from the add-on's: ${repair.kept.join(', ')}.`],
  ]
}

/**
 * The settings whose own value a project had before an add-on's installation and now holds the add-on's: a setting
 * whose remembered value differs from the one it holds now, or, in the {@link ENTRY_SECTIONS}, a setting whose
 * remembered entry of a key that the add-on sets differs from the entry it holds now. A setting that the project did
 * not have, or an entry that the add-on only adds, replaced nothing.
 * @param project - `project.godot` once the installation wrote the add-on's settings.
 * @param recorded - the add-on's settings with the project's own values.
 * @returns each replaced setting as `[section] key`, in the add-on's order.
 */
function replacedSettings(project: ProjectFile, recorded: readonly WrittenSetting[]): string[] {
  return recorded.filter((setting) => {
    const now = project.get(setting.section, setting.key)
    if (setting.before === undefined || now === undefined) return false
    const own = addedEntries(setting)
    const earlier = dictionaryEntries(setting.before)
    const held = dictionaryEntries(now)
    if (own === undefined || earlier === undefined || held === undefined) return !sameSetting(setting.before, now)
    return own.some((entry) => {
      const was = earlier.find(item => item.key === entry.key)
      const is = held.find(item => item.key === entry.key)
      return was !== undefined && is !== undefined && !sameValue(was.value, is.value)
    })
  }).map(settingName)
}

/**
 * The installation's note on the project's own setting values that the add-on's replaced, for the model.
 * @param replaced - the settings as {@link replacedSettings} names them.
 * @returns the note.
 */
function replacedNote(replaced: readonly string[]): string {
  return `It replaced the project's own values of these project.godot settings: ${replaced.join(', ')}. Removing the add-on puts back each one that still holds the add-on's value.`
}

/**
 * Edit `project.godot` as it is now: read it, apply the edit, and write it when its text changed.
 * @param projectDir - absolute project folder.
 * @param edit - the edit.
 * @returns the text before and after the edit, or undefined when the project has no `project.godot`.
 */
async function editProject(projectDir: string, edit: (project: ProjectFile) => void): Promise<ProjectEdit | undefined> {
  const path = join(projectDir, 'project.godot')
  const before = await readProjectText(projectDir, 'project.godot')
  if (before === undefined) return undefined
  const project = new ProjectFile(before)
  edit(project)
  const after = project.toString()
  if (after !== before) await writeFileAtomic(path, after, { mode: 0o644 })
  return { before, after }
}

/**
 * Undo an edit of `project.godot` in the file as it is now, keeping what others changed since (`revertEdit`).
 * @param projectDir - absolute project folder.
 * @param edit - the edit that {@link editProject} made.
 */
async function revertProject(projectDir: string, edit: ProjectEdit): Promise<void> {
  if (edit.after === edit.before) return
  const path = join(projectDir, 'project.godot')
  const current = await readProjectText(projectDir, 'project.godot')
  if (current === undefined) return
  const next = revertEdit(current, edit.before, edit.after)
  if (next !== current) await writeFileAtomic(path, next, { mode: 0o644 })
}

/**
 * A new folder of one installation in the project's staging folder. Another installation removes the staging folder
 * when it is empty, so a staging folder that disappears before this one's folder is in it is created again.
 * @param projectDir - absolute project folder.
 * @returns the staging folder and the new folder inside it.
 * @throws {GameAddonPathError} when the staging folder leads outside the project.
 */
async function stagingFolder(projectDir: string): Promise<StagingFolder> {
  for (;;) {
    const root = await projectFolder(projectDir, `${STATE_DIR}/staging`)
    const dir = join(root, randomUUID())
    try {
      await mkdir(dir)
      return { root, dir }
    } catch (error) {
      if (!isMissing(error)) throw error
    }
  }
}

/**
 * Create the folder of one backup inside an add-on's backups, named by the time of the change, with `-2`, `-3`, and so
 * on added when an earlier change took the name.
 * @param parent - the add-on's backups folder.
 * @param time - the time of the change.
 * @returns the new folder's name.
 */
async function newBackupFolder(parent: string, time: Date): Promise<string> {
  const stamp = time.toISOString().replaceAll(':', '-')
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? stamp : `${stamp}-${count}`
    try {
      await mkdir(join(parent, name))
      return name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** The steps that undo a change of a project which failed part way, each with what stays when it cannot be undone. */
class Rollback {
  private readonly steps: { readonly undo: () => Promise<void>; readonly stays: string }[] = []

  /**
   * Add the undo of one step that succeeded.
   * @param undo - puts back what the step changed.
   * @param stays - what stays in the project when the undo fails.
   */
  add(undo: () => Promise<void>, stays: string): void {
    this.steps.push({ undo, stays })
  }

  /**
   * Undo every step, the last one first, going on past an undo that fails.
   * @param error - the failure of the change.
   * @param change - the change's name for the message, such as `installation`.
   * @returns `error` when every step was undone, else a {@link GameAddonError} with the code
   *   `GAME_ADDON_UNDO_INCOMPLETE` and `error` as its cause, whose message adds what stays in the project.
   */
  async undo(error: unknown, change: string): Promise<unknown> {
    const stays: string[] = []
    for (const step of [...this.steps].reverse()) {
      try {
        await step.undo()
      } catch (failure) {
        stays.push(`${step.stays} (${(failure as Error).message})`)
      }
    }
    if (stays.length === 0) return error
    return new GameAddonError(`${(error as Error).message} The ${change} could not be undone completely: ${stays.join('; ')}.`, 'GAME_ADDON_UNDO_INCOMPLETE', { cause: error })
  }
}

/** The note of an installation that found no Godot runtime to import the project with. */
const NO_RUNTIME_NOTE = 'No Godot runtime is installed, so the project was not imported; godot_run imports it once Godot is installed.'

/** The note of an installation that was stopped after its add-ons took their places, before their import finished. */
const STOPPED_NOTE = 'The call was stopped before it imported the project; godot_run imports it.'

/**
 * The note of an installation whose import of the project failed after its add-ons took their places, where they stay.
 * @param error - the import's failure, such as too little free memory to start Godot.
 */
function importFailedNote(error: unknown): string {
  return `The project was not imported; godot_run imports it. The import failed: ${error instanceof Error ? error.message : String(error)}`
}

/**
 * The note of an installation of several add-ons that stopped at one whose installation could not be undone
 * completely, without importing the project over what that installation left.
 * @param id - the id of that add-on.
 */
function undoIncompleteNote(id: string): string {
  return `The project was not imported, because the installation of ${id} could not be undone completely; godot_run imports it once what that installation left in the project is dealt with.`
}

/**
 * Why an add-on of an installation of several did not start after the installation of another could not be undone
 * completely.
 * @param id - the id of the add-on whose installation could not be undone completely.
 */
function notStartedAfter(id: string): Error {
  return new Error(`Not started, because the installation of ${id} could not be undone completely; install this add-on in another call once what that installation left in the project is dealt with.`)
}

/** An add-on version's parts that order it: its release numbers and its pre-release identifiers. */
interface VersionOrder {
  readonly release: readonly number[]
  readonly prerelease: readonly string[]
}

/** The order of a version such as `1.2.0`, `2.0.0-beta6`, or `2.9.3+wasd.1`, or undefined for text that is none. */
function versionOrder(version: string): VersionOrder | undefined {
  const match = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]*)?$/u.exec(version.trim())
  if (match === null) return undefined
  return { release: (match[1] as string).split('.').map(Number), prerelease: match[2] === undefined ? [] : match[2].split('.') }
}

/** Compare two pre-release identifiers as semantic versions do: numbers by value and before words, words by text. */
function compareIdentifiers(a: string, b: string): number {
  const numeric = /^\d+$/u
  if (numeric.test(a) && numeric.test(b)) return Number(a) - Number(b)
  if (numeric.test(a) !== numeric.test(b)) return numeric.test(a) ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Compare two versions of an add-on as semantic versions are compared, with any number of release numbers: `1.2` is
 * `1.2.0`, a pre-release such as `2.0.0-beta6` comes before its release, and build metadata after `+`, such as a
 * pinned commit, orders nothing.
 * @param a - one version, such as a project's.
 * @param b - the other, such as the catalog's.
 * @returns a negative number when `a` is older, a positive one when it is newer, 0 when neither is, and undefined when
 *   either is no such version.
 */
function compareVersions(a: string, b: string): number | undefined {
  const first = versionOrder(a)
  const second = versionOrder(b)
  if (first === undefined || second === undefined) return undefined
  for (let index = 0; index < Math.max(first.release.length, second.release.length); index += 1) {
    const difference = (first.release[index] ?? 0) - (second.release[index] ?? 0)
    if (difference !== 0) return difference
  }
  // A release comes after its pre-releases.
  if (first.prerelease.length === 0 || second.prerelease.length === 0) return second.prerelease.length - first.prerelease.length
  for (let index = 0; index < Math.min(first.prerelease.length, second.prerelease.length); index += 1) {
    const difference = compareIdentifiers(first.prerelease[index] as string, second.prerelease[index] as string)
    if (difference !== 0) return difference
  }
  return first.prerelease.length - second.prerelease.length
}

/**
 * Whether a project's copy of an add-on is a newer version than the catalog's.
 * @param version - the copy's version, if anything names it.
 * @param addon - the catalog entry.
 */
function newerThanCatalog(version: string | undefined, addon: GameAddon): boolean {
  return version !== undefined && (compareVersions(version, addon.version) ?? 0) > 0
}

/** The note on the credit that an add-on's license requires, if it requires one. */
function creditNotes(addon: GameAddon): string[] {
  return addon.credit === undefined ? [] : [`Its license requires this credit in the game: ${addon.credit}`]
}

/** Why a signal fired, as an error. */
function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : new Error('The call was stopped.')
}

/** The refusal of an add-on that the user turned off in the Add-ons dialog, for the model. */
function turnedOffMessage(addon: GameAddon): string {
  return `The user turned ${addon.title} (${addon.id}) off in WASD Engine's Add-ons dialog, so agents cannot use it. Do the work without it, or ask the user to turn it on there.`
}

/**
 * A one-line view of a catalog entry for the tools and the dialog.
 * @param addon - the catalog entry.
 * @param allowed - whether agents may use the add-on.
 * @param presence - whether a project has the add-on (installed, found without a record, or absent) and its version;
 *   omitted outside a project.
 * @returns the view.
 */
export function addonView(addon: GameAddon, allowed: boolean, presence?: GameAddonPresence): GameAddonView {
  return {
    id: addon.id,
    title: addon.title,
    host: addon.host,
    version: addon.version,
    category: addon.category,
    cue: addon.cue,
    summary: addon.summary,
    useWhen: addon.useWhen,
    ...addon.avoidWhen === undefined ? {} : { avoidWhen: addon.avoidWhen },
    tags: addon.tags,
    stages: addon.stages,
    license: addon.license,
    ...addon.credit === undefined ? {} : { credit: addon.credit },
    homepage: addon.homepage,
    ...addon.archive === undefined
      ? { shipsWith: addon.blender?.kind === 'core' ? 'blender' as const : 'app' as const }
      : { bytes: addon.archive.bytes + (addon.assets?.bytes ?? 0) },
    ...addon.assets === undefined
      ? {}
      : { assets: { license: addon.assets.license, bytes: addon.assets.bytes, homepage: addon.assets.homepage } },
    conflicts: addon.conflicts ?? [],
    allowed,
    ...presence === undefined ? {} : { presence },
  }
}

/**
 * What an add-on's guide says first when the project's copy of a Godot add-on is another version than the catalog's,
 * whose guide it is, or a copy without a record whose version nothing names: the two versions, saying when the guide's
 * is the older one, the call that lists what the copy declares, and the call that puts the catalog's version in its
 * place, which keeps the old folder, with any changes made in it, in the add-on's backups and needs `replace` for a
 * copy without a record or a newer one. A Blender add-on has no copy in the project.
 * @param addon - the catalog entry.
 * @param presence - the add-on's presence in the project; undefined outside a project.
 * @returns the note, or an empty string when there is nothing to note.
 */
export function copyVersionNote(addon: GameAddon, presence: GameAddonPresence | undefined): string {
  if (addon.godot === undefined || presence === undefined || presence.state === 'absent' || presence.version === addon.version) return ''
  const kept = `keeps the old folder, with any changes made in it, in ${BACKUPS_DIR}/${addon.id}/`
  const newer = newerThanCatalog(presence.version, addon)
  const guide = `this guide is for ${newer ? 'the older ' : ''}${addon.version}`
  if (presence.state === 'installed') {
    return `This project has ${addon.title} ${presence.version}; ${guide}. game_addons action api, id ${addon.id}, lists what the project's copy declares; action install, id ${addon.id}, ${newer ? 'replace true, ' : ''}replaces ${presence.version} with ${addon.version} and ${kept}.`
  }
  const copy = presence.version === undefined ? `a copy of ${addon.title} of unknown version` : `a copy of ${addon.title} ${presence.version}`
  return `This project has ${copy} without a WASD Engine record; ${guide}. game_addons action api, id ${addon.id}, lists what the copy declares; action install, id ${addon.id}, replace true, puts ${addon.version} in its place and ${kept}.`
}

/** Installs, removes, and reports catalog add-ons in game projects. */
export class GameAddonManager {
  /** The last queued write of the store index; settles without a value, whatever the write's outcome. */
  private storeIndexWrites: Promise<void> = Promise.resolve()
  /** The last queued refresh of the store; settles without a value, whatever the refresh's outcome. */
  private storeRefreshes: Promise<void> = Promise.resolve()

  /**
   * @param options - catalog, downloads, Blender store, import step, clock, change listener, and the user's switches.
   */
  constructor(private readonly options: GameAddonManagerOptions) {}

  /** The loaded catalog. */
  get catalog(): GameAddonCatalog {
    return this.options.catalog
  }

  /**
   * Whether agents may use an add-on.
   * @param id - catalog id.
   * @returns false for an add-on that the user turned off.
   */
  allowed(id: string): boolean {
    return this.options.allowed(id)
  }

  /**
   * The catalog entries that agents may use.
   * @returns the entries the user has not turned off, in catalog order.
   */
  allowedEntries(): GameAddon[] {
    return this.catalog.entries.filter(addon => this.options.allowed(addon.id))
  }

  /**
   * How a project uses each catalog add-on.
   * @param projectDir - absolute project folder.
   * @returns the presence of every catalog add-on, by id.
   */
  async presence(projectDir: string): Promise<Map<string, GameAddonPresence>> {
    return await this.presenceOf(projectDir, await readRecord(projectDir))
  }

  /**
   * Every catalog add-on with whether agents may use it, and its presence in a project when one is given.
   * @param projectDir - absolute project folder, or undefined.
   * @returns the views in catalog order.
   */
  async views(projectDir: string | undefined): Promise<GameAddonView[]> {
    const presence = projectDir === undefined ? undefined : await this.presence(projectDir)
    return this.catalog.entries.map(addon => addonView(addon, this.options.allowed(addon.id), presence?.get(addon.id)))
  }

  /**
   * Search the add-ons that agents may use, with each one's presence in a project when one is given.
   * @param query - words and filters.
   * @param projectDir - absolute project folder, or undefined.
   * @returns matching add-ons, best first.
   */
  async search(query: CatalogQuery, projectDir: string | undefined): Promise<GameAddonView[]> {
    const presence = projectDir === undefined ? undefined : await this.presence(projectDir)
    return searchCatalog(this.allowedEntries(), query).map(addon => addonView(addon, true, presence?.get(addon.id)))
  }

  /**
   * The add-ons whose guides apply to a project: installed ones and catalog add-ons found in its `addons` folder that
   * agents may use.
   * @param projectDir - absolute project folder.
   * @returns catalog ids in catalog order.
   */
  async guided(projectDir: string): Promise<string[]> {
    const presence = await this.presence(projectDir)
    return this.allowedEntries().filter(addon => presence.get(addon.id)?.state !== 'absent').map(addon => addon.id)
  }

  /**
   * The catalog entry of an id.
   * @param id - catalog id.
   * @returns the entry.
   * @throws {GameAddonError} for an unknown id.
   */
  entry(id: string): GameAddon {
    const addon = this.catalog.get(id)
    if (addon === undefined) throw new GameAddonError(`No catalog add-on has the id ${JSON.stringify(id)}; search the catalog for its id.`, 'GAME_ADDON_NOT_FOUND')
    return addon
  }

  /**
   * The catalog entry of an id that agents may use.
   * @param id - catalog id.
   * @returns the entry.
   * @throws {GameAddonError} for an unknown id, and for an add-on that the user turned off.
   */
  usableEntry(id: string): GameAddon {
    const addon = this.entry(id)
    if (!this.options.allowed(addon.id)) throw new GameAddonError(turnedOffMessage(addon), 'GAME_ADDON_PERMISSION_DENIED')
    return addon
  }

  /**
   * Install one catalog add-on into a project. Installations and removals of one project take turns while they change
   * its files.
   * @param projectDir - absolute folder that holds `project.godot`.
   * @param id - catalog id.
   * @param options - whether to replace a folder copied in by hand or a newer version than the catalog's.
   * @param signal - cancellation; until the add-on takes its place it leaves the project as it was, afterwards it stops
   *   only the import of the project.
   * @returns the recorded add-on, the import's problems, and notes, such as one on an import that was skipped,
   *   stopped, or failed, which leaves the add-on in place.
   * @throws {GameAddonError} for an unknown id, an add-on that the user turned off, a conflicting add-on, an occupied
   *   folder or autoload name, a newer version in the project without `replace`, or a failed step; a failed step is
   *   undone, and the message names what could not be put back.
   */
  async install(projectDir: string, id: string, options: InstallOptions, signal: AbortSignal): Promise<GameAddonInstallResult> {
    const addon = this.usableEntry(id)
    if (addon.host !== 'godot') return await this.installBlender(projectDir, addon, signal)
    const commit = await this.placeGodot(projectDir, addon, options, signal)
    const imported = await this.importAfter(projectDir, [addon], signal)
    return {
      addon: commit.addon, projectDir, unchanged: commit.unchanged, importIssues: imported.issues,
      notes: [...commit.notes, ...imported.notes, ...creditNotes(addon)],
    }
  }

  /**
   * Install several catalog add-ons into a project one after another, as {@link install} installs one, and import the
   * project once after the last. An add-on that fails is undone as one installation is and does not stop the others,
   * unless its undo failed too (`GAME_ADDON_UNDO_INCOMPLETE`): then the add-ons after it do not start, and the project
   * is not imported over what its installation left.
   * @param projectDir - absolute folder that holds `project.godot`.
   * @param ids - catalog ids in the order to install them; an id named twice installs once.
   * @param options - whether to replace folders copied in by hand and newer versions than the catalog's.
   * @param signal - cancellation of the whole call: an add-on that has not started once it fires is not installed, and
   *   the import of the project does not start, or stops.
   * @returns each add-on's outcome in the order named, whether the project was imported, the import's problems, and the
   *   call's notes, such as one on an import that was skipped, stopped, or failed.
   * @throws the add-on's own error when the call named one add-on and it failed, a {@link GameAddonError}
   *   `GAME_ADDON_BATCH_FAILED` when every one of several failed, and the signal's reason when it fired before any
   *   add-on was installed.
   */
  async installAll(
    projectDir: string, ids: readonly string[], options: InstallOptions, signal: AbortSignal,
  ): Promise<GameAddonBatchInstallResult> {
    const outcomes: GameAddonBatchOutcome[] = []
    const placed: GameAddon[] = []
    // The add-on whose installation left part of it in the project, after which no other one starts.
    let leftover: string | undefined
    for (const id of new Set(ids)) {
      if (leftover !== undefined) {
        outcomes.push({ state: 'failed', id, error: notStartedAfter(leftover) })
        continue
      }
      if (signal.aborted) {
        outcomes.push({ state: 'failed', id, error: abortReason(signal) })
        continue
      }
      try {
        outcomes.push(await this.installOne(projectDir, id, options, signal, placed))
      } catch (error) {
        // A failed installation undid its own steps, so the next add-on goes on in the same project; one whose undo
        // failed too left part of itself there, which ends the call.
        const failure = error instanceof Error ? error : new Error(String(error))
        outcomes.push({ state: 'failed', id, error: failure })
        if (failure instanceof GameAddonError && failure.code === 'GAME_ADDON_UNDO_INCOMPLETE') leftover = id
      }
    }
    const failed = outcomes.flatMap(outcome => outcome.state === 'failed' ? [outcome] : [])
    if (failed.length === outcomes.length) {
      // What an installation that could not be undone completely left in the project outweighs a stop.
      if (leftover === undefined) signal.throwIfAborted()
      throw batchFailure(`None of the ${outcomes.length} add-ons was installed`, failed)
    }
    if (placed.length === 0) return { projectDir, outcomes, imported: false, importIssues: [], notes: [] }
    if (leftover !== undefined) return { projectDir, outcomes, imported: false, importIssues: [], notes: [undoIncompleteNote(leftover)] }
    if (signal.aborted) return { projectDir, outcomes, imported: false, importIssues: [], notes: [STOPPED_NOTE] }
    const imported = await this.importAfter(projectDir, placed, signal)
    return { projectDir, outcomes, imported: imported.imported, importIssues: imported.issues, notes: imported.notes }
  }

  /**
   * Install one add-on of {@link installAll} without importing the project.
   * @param placed - receives the add-on when it is a Godot add-on now in place, which the import after the last covers.
   * @returns its outcome.
   */
  private async installOne(
    projectDir: string, id: string, options: InstallOptions, signal: AbortSignal, placed: GameAddon[],
  ): Promise<GameAddonBatchOutcome> {
    const addon = this.usableEntry(id)
    if (addon.host !== 'godot') {
      const installed = await this.installBlender(projectDir, addon, signal)
      return { state: 'installed', id, addon: installed.addon, unchanged: installed.unchanged, notes: installed.notes }
    }
    const commit = await this.placeGodot(projectDir, addon, options, signal)
    placed.push(addon)
    return { state: 'installed', id, addon: commit.addon, unchanged: commit.unchanged, notes: [...commit.notes, ...creditNotes(addon)] }
  }

  /**
   * Remove one add-on from a project: an installed one by its record, or a catalog add-on found in `res://addons/`. The
   * add-on's folder moves to a new backup folder of the add-on, `.wasdengine/backups/<id>/<time>/`, beside the backups
   * of earlier changes.
   * @param projectDir - absolute folder that holds `project.godot`.
   * @param id - catalog id.
   * @param signal - cancellation before the removal changes the project.
   * @returns the paths taken out, their backup folder, the project files that still name the add-on, and the settings
   *   that keep values the project gave them since the installation.
   * @throws {GameAddonError} when the project does not have the add-on, or when its record lists a path outside the
   *   add-on's folder; nothing changes then. A failed step is undone, and the message names what could not be put back.
   * @throws {GameAddonPathError} when a folder on the way to the add-on leads outside the project; nothing changes then.
   */
  async remove(projectDir: string, id: string, signal: AbortSignal): Promise<GameAddonRemoveResult> {
    const addon = this.entry(id)
    // A project without the add-on is refused before the scan.
    await this.removalPlan(projectDir, addon, await readRecord(projectDir))
    // The scan reads only files outside the add-on's folder, which the removal leaves as they are, so it runs before
    // the removal, where a Stop changes nothing.
    const references = addon.godot === undefined ? [] : await this.references(projectDir, addon, signal)
    const removal = await lockRecord(projectDir, async record => await this.commitRemoval(projectDir, addon, record), signal)
    this.options.changed(projectDir)
    return {
      id,
      projectDir,
      removed: removal.removed,
      ...removal.backup === undefined ? {} : { backup: removal.backup },
      references,
      ...removal.kept === undefined ? {} : { kept: removal.kept },
    }
  }

  /**
   * Move entries that a removal or a replacement takes out of a project into a new backup folder of the add-on,
   * `.wasdengine/backups/<id>/<time>/`, each at its project-relative path; no earlier backup is changed. The backups
   * folder holds a `.gitignore` that keeps it out of version control.
   * @param projectDir - absolute project folder.
   * @param id - catalog id.
   * @param taken - each entry's project-relative path and current location.
   * @param rollback - receives the undo of each move.
   * @returns the project-relative backup folder.
   * @throws {GameAddonPathError} when the backups folder leads outside the project.
   */
  private async keepBackup(projectDir: string, id: string, taken: readonly TakenEntry[], rollback: Rollback): Promise<string> {
    const backups = await projectFolder(projectDir, BACKUPS_DIR)
    try {
      // Exclusive creation never writes through a link that the project put there.
      await writeFile(join(backups, '.gitignore'), BACKUPS_IGNORE, { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const parent = await projectFolder(projectDir, `${BACKUPS_DIR}/${id}`)
    const name = await newBackupFolder(parent, this.options.now())
    const folder = join(parent, name)
    const backup = `${BACKUPS_DIR}/${id}/${name}`
    rollback.add(async () => {
      await removeEmptyFolders(folder)
      await removeEmpty(parent)
    }, `the empty folders of ${backup}`)
    for (const entry of taken) {
      const target = join(folder, ...entry.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await rename(entry.location, target)
      rollback.add(async () => { await rename(target, entry.location) }, `${entry.path} is in ${backup}/${entry.path}`)
    }
    return backup
  }

  /**
   * Move the add-on folder that an installation replaced from the installation's trash to a new backup of the add-on.
   * @param projectDir - absolute project folder.
   * @param id - catalog id.
   * @param replaced - the folder's project-relative path and its place in the trash.
   * @returns a note that says where the replaced folder is, also when it could not move and stays in the trash.
   */
  private async keepReplaced(projectDir: string, id: string, replaced: TakenEntry): Promise<string> {
    const rollback = new Rollback()
    let backup: string
    try {
      backup = await this.keepBackup(projectDir, id, [replaced], rollback)
    } catch (error) {
      // The installation is complete, so a failed move only leaves the replaced folder in the trash, which the note names.
      await rollback.undo(error, 'move to the backup')
      return `The ${replaced.path} folder it replaced stays in ${STATE_DIR}/trash/${basename(replaced.location)}, because it could not move to the add-on's backup: ${(error as Error).message}`
    }
    await removeEmpty(dirname(replaced.location)).catch((error: unknown) => {
      // An empty trash folder that cannot be removed holds nothing; the installation is complete.
      void error
    })
    return `The ${replaced.path} folder it replaced is kept in ${backup}/${replaced.path}.`
  }

  /**
   * Put a Godot add-on in place in a project: its folder, its `project.godot` entries, its notice, and its record.
   * @returns what the record lists and the step's notes.
   */
  private async placeGodot(
    projectDir: string,
    addon: GameAddon,
    options: InstallOptions,
    signal: AbortSignal,
  ): Promise<CommittedInstall> {
    let staged: StagedAddon | undefined
    let commit: CommittedInstall | undefined
    try {
      // The check before the download refuses an installation without downloading anything; the check under the
      // record's lock decides.
      if (await this.checkGodotInstall(projectDir, addon, options, await readRecord(projectDir)) === undefined) {
        staged = await this.stage(projectDir, addon, signal)
      }
      for (;;) {
        const current = staged
        commit = await lockRecord(projectDir, async record => await this.commitGodot(projectDir, addon, options, record, current), signal)
        if (commit !== undefined) break
        // Another change took the add-on out after the first check found it in place.
        staged = await this.stage(projectDir, addon, signal)
      }
    } finally {
      if (staged !== undefined) await this.unstage(staged)
    }
    this.options.changed(projectDir)
    return commit
  }

  /**
   * Import a project after Godot add-ons took their places, twice when one of them needs a second pass. The add-ons
   * stay in place whatever the import does.
   * @param projectDir - absolute project folder.
   * @param addons - the Godot add-ons in place; at least one.
   * @param signal - cancellation of the import.
   * @returns whether the project was imported, the last pass's problems, and the note on an import that was skipped,
   *   stopped, or failed.
   */
  private async importAfter(
    projectDir: string, addons: readonly GameAddon[], signal: AbortSignal,
  ): Promise<{ imported: boolean; issues: string[]; notes: string[] }> {
    const passes = addons.some(addon => addon.godot?.importTwice === true) ? 2 : 1
    for (let pass = 0; ; pass += 1) {
      let report: ImportReport | undefined
      try {
        report = await this.options.importProject(projectDir, signal)
      } catch (error) {
        // The add-ons took their places, which the result must report, so a failed import is a note of it.
        return { imported: false, issues: [], notes: [signal.aborted ? STOPPED_NOTE : importFailedNote(error)] }
      }
      // An import that a stop cut short may still report what it logged, but did not import the project completely.
      if (signal.aborted) return { imported: false, issues: [], notes: [STOPPED_NOTE] }
      if (report === undefined) return { imported: false, issues: [], notes: [NO_RUNTIME_NOTE] }
      if (pass === passes - 1) return { imported: true, issues: report.issues.slice(0, LISTED_ISSUES), notes: [] }
    }
  }

  /**
   * Check that a Godot installation may change the project as it is now.
   * @returns the add-on's record entry when the project has the catalog's version with its folder in place, else
   *   undefined.
   * @throws {GameAddonError} for a conflicting add-on, a project without `project.godot`, a copy without a record or a
   *   recorded newer version than the catalog's when `replace` is not set, or an autoload name that another script
   *   holds.
   */
  private async checkGodotInstall(
    projectDir: string,
    addon: GameAddon,
    options: InstallOptions,
    entries: readonly InstalledGameAddon[],
  ): Promise<InstalledGameAddon | undefined> {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    const folderPath = addonFolder(addon)
    const presence = await this.presenceOf(projectDir, entries)
    this.checkConflicts(addon, presence)
    const projectText = await readProjectText(projectDir, 'project.godot')
    if (projectText === undefined) throw new GameAddonError(`No project.godot in ${projectDir}.`, 'GAME_ADDON_PROJECT_NOT_FOUND')
    const own = presence.get(addon.id) ?? { state: 'absent' }
    if (own.state === 'found' && options.replace !== true) {
      const version = own.version === undefined ? '' : ` (version ${own.version})`
      throw new GameAddonError(`${folderPath}${version} is already in the project without a WASD Engine record. Install with replace: true to replace it with ${addon.title} ${addon.version}, or keep it: its guide is listed either way.`, 'GAME_ADDON_ALREADY_EXISTS')
    }
    if (own.state === 'installed' && options.replace !== true && newerThanCatalog(own.version, addon)) {
      throw new GameAddonError(`The project has ${addon.title} ${own.version}, which is newer than the catalog's ${addon.version}. Install with replace: true to replace it with the older ${addon.version}, or keep it: its guide, written for ${addon.version}, is listed either way.`, 'GAME_ADDON_ALREADY_EXISTS')
    }
    const project = new ProjectFile(projectText)
    for (const autoload of godot.autoloads ?? []) {
      const current = project.autoload(autoload.name)
      if (current !== undefined && current !== autoload.path) {
        throw new GameAddonError(`The autoload ${autoload.name} already points to ${current}; ${addon.title} needs that name for ${autoload.path}. Rename or remove that autoload first.`, 'GAME_ADDON_CONFLICT')
      }
    }
    // A recorded add-on whose folder was deleted installs again.
    if (own.state !== 'installed' || own.version !== addon.version || await projectEntry(projectDir, folderPath) === undefined) return undefined
    return entries.find(item => item.id === addon.id)
  }

  /**
   * Download a Godot add-on's archive and unpack its folder into a new staging folder of the project, without the
   * paths its entry leaves out, with its license file and the files of its overlay folders; an add-on without an
   * archive is its overlay folders' files alone. A project archive, such as a starter kit, loses its `project.godot`
   * and gets its `res://` paths rewritten to the add-on folder.
   * @returns the staged folder; on failure nothing of it is left.
   */
  private async stage(projectDir: string, addon: GameAddon, signal: AbortSignal): Promise<StagedAddon> {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    const archive = addon.archive
    const archivePath = archive === undefined ? undefined : (await cachedArchive(archive, this.options.downloads, signal)).path
    const staging = await stagingFolder(projectDir)
    const folder = join(staging.dir, godot.addonDir)
    try {
      let licenseText = standardLicenseText(addon.license, addon.copyright)
      if (archive === undefined || archivePath === undefined) {
        await mkdir(folder, { recursive: true })
      } else {
        const files = await unpackFolder(archivePath, archive.root, folder, signal, {
          ...archive.exclude === undefined ? {} : { exclude: archive.exclude },
          ...archive.projectRoot === true ? { skip: PROJECT_ROOT_SKIPPED } : {},
        })
        if (archive.projectRoot === true) await rebaseProjectPaths(folder, files, `res://addons/${godot.addonDir}/`, signal)
        licenseText = await this.licenseText(addon, archivePath, folder, files)
        const rootPrefix = archive.root === '' ? '' : `${archive.root}/`
        const licenseOutside = archive.license !== undefined && !archive.license.startsWith(rootPrefix)
        if (licenseOutside && licenseText !== undefined && !files.some(file => LICENSE_NAMES.test(file))) {
          await writeFile(join(folder, 'LICENSE'), licenseText, { flag: 'wx' })
        }
      }
      for (const overlay of godot.overlay ?? []) await this.addOverlay(addon, overlay, folder, signal)
      signal.throwIfAborted()
      return { ...staging, folder, licenseText }
    } catch (error) {
      await this.unstage(staging)
      throw error
    }
  }

  /** Delete an installation's staging folder, and the project's staging folder when no other installation uses it. */
  private async unstage(staging: StagingFolder): Promise<void> {
    const removal = rm(staging.dir, { recursive: true, force: true }).then(async () => { await removeEmpty(staging.root) })
    await removal.catch((error: unknown) => {
      // Files that another program holds, as Windows antivirus can, stay as unused files in .wasdengine/staging; the
      // installation's outcome does not depend on them.
      void error
    })
  }

  /**
   * The project record of an add-on installed now.
   * @param addon - the catalog entry.
   * @param paths - the project folders the installation wrote.
   * @returns the record, with the archive the installation came from when the entry has one.
   */
  private installedRecord(addon: GameAddon, paths: string[]): InstalledGameAddon {
    return {
      id: addon.id,
      title: addon.title,
      host: addon.host,
      version: addon.version,
      license: addon.license,
      ...addon.archive === undefined ? {} : { source: addon.archive.url, sha256: addon.archive.sha256 },
      paths,
      installedAt: this.options.now().toISOString(),
    }
  }

  /**
   * The locked step of a Godot installation: check the project again, then move the staged folder into place, enable
   * the add-on in `project.godot`, moving its settings from what an earlier installation wrote to the add-on's, write
   * its notice, and record it, or, when the project has the catalog's version in place, only put back the
   * `project.godot` entries that the project lost. A failed step undoes the steps before it.
   * @param staged - the unpacked add-on, or undefined when the first check found it in place.
   * @returns what was recorded, or undefined when the add-on needs a staged folder that the caller has not made.
   */
  private async commitGodot(
    projectDir: string,
    addon: GameAddon,
    options: InstallOptions,
    record: HeldRecord,
    staged: StagedAddon | undefined,
  ): Promise<CommittedInstall | undefined> {
    const current = await this.checkGodotInstall(projectDir, addon, options, record.entries)
    if (current !== undefined) {
      // A reinstallation at the same version only puts back what the project lost.
      let repair: Repair = { restored: [], kept: [] }
      await editProject(projectDir, (project) => { repair = this.repairInProject(project, addon) })
      return { addon: current, unchanged: true, notes: repairNotes(repair) }
    }
    if (staged === undefined) return undefined
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    const folderPath = addonFolder(addon)
    const installed = this.installedRecord(addon, [folderPath])
    const root = await realpath(projectDir)
    const others = this.otherSettings(await this.presenceOf(projectDir, record.entries), record, addon.id)
    const stored = record.settings.get(addon.id)
    const earlier = record.entries.find(item => item.id === addon.id)
    const rollback = new Rollback()
    // The add-on folder that the installation replaced, until it moves to the add-on's backup.
    let replaced: TakenEntry | undefined
    // The settings whose own values in the project the add-on's replaced.
    let displaced: string[] = []
    try {
      const addonsExisted = await projectEntry(projectDir, 'addons') !== undefined
      const addons = await projectFolder(projectDir, 'addons')
      if (!addonsExisted) rollback.add(async () => { await removeEmpty(addons) }, 'an empty addons folder')
      const previous = await projectEntry(projectDir, folderPath)
      if (previous !== undefined) {
        const trashRoot = await projectFolder(projectDir, `${STATE_DIR}/trash`)
        rollback.add(async () => { await removeEmpty(trashRoot) }, `an empty ${STATE_DIR}/trash folder`)
        const trash = join(trashRoot, randomUUID())
        await rename(previous, trash)
        rollback.add(async () => { await rename(trash, previous) }, `the ${folderPath} folder it replaced is in ${projectRelative(root, trash)}`)
        replaced = { path: folderPath, location: trash }
      }
      const target = join(addons, godot.addonDir)
      await rename(staged.folder, target)
      rollback.add(async () => { await rename(target, staged.folder) }, `${folderPath} holds ${addon.title} ${addon.version}`)
      // A copy without a record counts as the catalog's version, and a project without the add-on has nothing of it.
      const written = earlier !== undefined || previous !== undefined || stored !== undefined ? writtenSettings(addon, earlier, stored) : []
      // The project's own values are read in the same edit that changes them.
      let recorded: WrittenSetting[] = []
      const enabled = await editProject(projectDir, (project) => {
        this.enableInProject(project, addon)
        recorded = replaceSettings(project, written, godot.settings ?? [], others)
        displaced = replacedSettings(project, recorded)
      })
      if (enabled === undefined) throw new GameAddonError(`No project.godot in ${projectDir}.`, 'GAME_ADDON_PROJECT_NOT_FOUND')
      rollback.add(async () => { await revertProject(projectDir, enabled) }, `project.godot enables ${addon.title}`)
      if (recorded.length > 0 || stored !== undefined) {
        const settings = new Map(record.settings)
        if (recorded.length > 0) settings.set(addon.id, recorded)
        else settings.delete(addon.id)
        await record.writeSettings(settings)
        rollback.add(async () => { await record.writeSettings(record.settings) }, `${STATE_DIR}/${SETTINGS_FILE} holds the settings of ${addon.title} ${addon.version}`)
      }
      const notice = await readNotice(projectDir, addon.id)
      await writeNotice(projectDir, noticeSection(addon, staged.licenseText), addon.id)
      rollback.add(async () => {
        if (notice === undefined) await removeNotice(projectDir, addon.id)
        else await writeNotice(projectDir, notice, addon.id)
      }, `${NOTICES_FILE} holds the notice of ${addon.title} ${addon.version}`)
      await record.write([...record.entries.filter(item => item.id !== addon.id), installed])
    } catch (error) {
      throw await rollback.undo(error, 'installation')
    }
    const notes = [
      ...replaced === undefined ? [] : [await this.keepReplaced(projectDir, addon.id, replaced)],
      ...displaced.length === 0 ? [] : [replacedNote(displaced)],
    ]
    return { addon: installed, unchanged: false, notes }
  }

  private async installBlender(projectDir: string, addon: GameAddon, signal: AbortSignal): Promise<GameAddonInstallResult> {
    const blender = addon.blender as NonNullable<GameAddon['blender']>
    // The check before the downloads refuses a conflicting add-on without downloading anything; the check under the
    // record's lock decides.
    this.checkConflicts(addon, await this.presence(projectDir))
    await this.writeStoreIndex(signal)
    for (const part of this.storeParts(addon, blender, signal)) {
      await this.storeFolder(part.folder, addon, await part.source(), part.check, signal)
    }
    const installed = this.installedRecord(addon, [])
    const commit = await lockRecord(projectDir, async (record): Promise<CommittedInstall> => {
      this.checkConflicts(addon, await this.presenceOf(projectDir, record.entries))
      const previous = record.entries.find(item => item.id === addon.id)
      if (previous !== undefined && previous.version === addon.version) return { addon: previous, unchanged: true, notes: [] }
      await record.write([...record.entries.filter(item => item.id !== addon.id), installed])
      return { addon: installed, unchanged: false, notes: [] }
    }, signal)
    this.options.changed(projectDir)
    return {
      addon: commit.addon,
      projectDir,
      unchanged: commit.unchanged,
      importIssues: [],
      notes: [`In each Blender Session, run \`import wasd_addons; wasd_addons.enable("${addon.id}")\` with mcp__wasd_blender__execute_python before using ${addon.title}.`],
    }
  }

  /** The presence of every catalog add-on in a project with the given record entries. */
  private async presenceOf(projectDir: string, entries: readonly InstalledGameAddon[]): Promise<Map<string, GameAddonPresence>> {
    const recorded = new Map(entries.map(addon => [addon.id, addon]))
    const result = new Map<string, GameAddonPresence>()
    for (const addon of this.catalog.entries) {
      const record = recorded.get(addon.id)
      if (record !== undefined) {
        result.set(addon.id, { state: 'installed', version: record.version })
        continue
      }
      if (addon.godot !== undefined) {
        const folder = join(projectDir, ...addonFolder(addon).split('/'))
        if (await exists(folder)) {
          const cfg = addon.godot.plugin === undefined ? undefined : await readText(join(folder, addon.godot.plugin))
          const version = cfg === undefined ? undefined : pluginVersion(cfg)
          result.set(addon.id, { state: 'found', ...version === undefined ? {} : { version } })
          continue
        }
      }
      result.set(addon.id, { state: 'absent' })
    }
    return result
  }

  /**
   * Refuse an add-on whose conflict the project has.
   * @throws {GameAddonError} naming the add-on in the project that does the same job.
   */
  private checkConflicts(addon: GameAddon, presence: ReadonlyMap<string, GameAddonPresence>): void {
    for (const other of addon.conflicts ?? []) {
      const state = presence.get(other)?.state
      if (state !== undefined && state !== 'absent') {
        const title = this.catalog.get(other)?.title ?? other
        throw new GameAddonError(`${title} (${other}) is already in this project and does the same job as ${addon.title}; keep it, or remove it first.`, 'GAME_ADDON_CONFLICT')
      }
    }
  }

  /**
   * What a removal takes out of a project as it is now.
   * @returns the entries of the add-on's recorded paths that exist, each with its location; none for a Blender add-on.
   * @throws {GameAddonError} when the project does not have the add-on, or when its record lists a path outside the
   *   add-on's folder.
   * @throws {GameAddonPathError} when a folder on the way to the add-on leads outside the project.
   */
  private async removalPlan(projectDir: string, addon: GameAddon, entries: readonly InstalledGameAddon[]): Promise<TakenEntry[]> {
    const record = entries.find(item => item.id === addon.id)
    const presence = (await this.presenceOf(projectDir, entries)).get(addon.id)
    if (record === undefined && presence?.state !== 'found') throw new GameAddonError(`${addon.title} is not in this project.`, 'GAME_ADDON_NOT_INSTALLED')
    if (addon.godot === undefined) return []
    const folder = addonFolder(addon)
    const paths = record?.paths ?? [folder]
    const foreign = paths.filter(path => path !== folder && !path.startsWith(`${folder}/`))
    if (foreign.length > 0) {
      throw new GameAddonError(`${STATE_DIR}/${RECORD_FILE} lists ${foreign.join(', ')} for ${addon.title}, outside its folder ${folder}, so nothing was removed. Fix or delete that entry of the record.`, 'GAME_ADDON_RECORD_CORRUPT')
    }
    const taken: TakenEntry[] = []
    for (const path of outermost(paths)) {
      const location = await projectEntry(projectDir, path)
      if (location !== undefined) taken.push({ path, location })
    }
    return taken
  }

  /**
   * The locked step of a removal: check the project again, then move the add-on's folder to a new backup, take its
   * entries out of `project.godot` and its notice out of the notices, and drop it from the record. A failed step undoes
   * the steps before it.
   * @returns the paths taken out, their backup folder, and the settings that keep values the project gave them.
   */
  private async commitRemoval(projectDir: string, addon: GameAddon, record: HeldRecord): Promise<CommittedRemoval> {
    const taken = await this.removalPlan(projectDir, addon, record.entries)
    const rollback = new Rollback()
    // The settings that keep values the project gave them since the installation.
    let kept: string[] = []
    try {
      const backup = taken.length === 0 ? undefined : await this.keepBackup(projectDir, addon.id, taken, rollback)
      if (addon.godot !== undefined) {
        const shared = new Set(settingIds(this.otherSettings(await this.presenceOf(projectDir, record.entries), record, addon.id)))
        const stored = record.settings.get(addon.id)
        const written = writtenSettings(addon, record.entries.find(item => item.id === addon.id), stored)
        const disabled = await editProject(projectDir, (project) => {
          this.disableInProject(project, addon)
          kept = takeOutSettings(project, written, shared)
        })
        if (disabled !== undefined) rollback.add(async () => { await revertProject(projectDir, disabled) }, `project.godot no longer enables ${addon.title}`)
        if (stored !== undefined) {
          const others = new Map(record.settings)
          others.delete(addon.id)
          await record.writeSettings(others)
          rollback.add(async () => { await record.writeSettings(record.settings) }, `${STATE_DIR}/${SETTINGS_FILE} no longer holds the settings ${addon.title} wrote`)
        }
        const notice = await removeNotice(projectDir, addon.id)
        if (notice !== undefined) rollback.add(async () => { await writeNotice(projectDir, notice, addon.id) }, `${NOTICES_FILE} no longer holds the notice of ${addon.title}`)
      }
      if (record.entries.some(item => item.id === addon.id)) await record.write(record.entries.filter(item => item.id !== addon.id))
      return { removed: taken.map(entry => entry.path), ...backup === undefined ? {} : { backup }, ...kept.length === 0 ? {} : { kept } }
    } catch (error) {
      throw await rollback.undo(error, 'removal')
    }
  }

  /**
   * The store folders of a Blender add-on: the extension's, from its archive or its catalog files, and its asset
   * pack's; an add-on that ships inside Blender has neither.
   */
  private storeParts(addon: GameAddon, blender: NonNullable<GameAddon['blender']>, signal: AbortSignal): StorePart[] {
    const parts: StorePart[] = []
    const extension = join(this.options.blenderStore, blender.module)
    if (addon.archive !== undefined) {
      const archive = addon.archive
      parts.push({
        folder: extension,
        source: () => Promise.resolve(this.archiveSource(archive, signal)),
        check: (files) => {
          if (!files.includes('blender_manifest.toml') && !files.includes('__init__.py')) {
            const root = archive.root === '' ? 'its root' : archive.root
            throw new GameAddonError(`The archive of ${addon.title} has neither blender_manifest.toml nor __init__.py under ${root}.`, 'GAME_ADDON_CATALOG_INVALID')
          }
        },
      })
    } else if (blender.files !== undefined) {
      const files = join(this.catalog.dir, ...blender.files.split('/'))
      parts.push({
        folder: extension,
        source: async () => await catalogFilesSource(files, await catalogFiles(files)),
        check: () => undefined,
      })
    }
    if (addon.assets !== undefined) {
      const assets = addon.assets
      parts.push({
        folder: this.assetsFolder(addon),
        source: () => Promise.resolve(this.archiveSource(assets, signal)),
        check: () => undefined,
      })
    }
    return parts
  }

  /**
   * Bring the store folders that an earlier catalog filled up to this catalog, one add-on after another, so that the
   * Blender workers of every project that installed an earlier version load the catalog's version: of each Blender
   * add-on that the user has not turned off, each store folder whose marker names other content than the catalog's
   * is filled again as an installation fills it, downloading an archive that the app does not ship. A folder that no
   * installation filled stays absent. Calls run one after another.
   * @param signal - cancellation of the downloads and of the waits for the folders' locks.
   * @returns the add-ons whose folders could not be brought up to the catalog, each with its error, in catalog order;
   *   each folder that could not follow keeps what it held.
   * @throws the abort reason once `signal` aborts.
   */
  async refreshStore(signal: AbortSignal): Promise<StoreRefreshFailure[]> {
    const refresh = this.storeRefreshes.then(async () => await this.refreshOutdated(signal))
    this.storeRefreshes = refresh.then(() => undefined, () => undefined)
    return await refresh
  }

  private async refreshOutdated(signal: AbortSignal): Promise<StoreRefreshFailure[]> {
    const failures: StoreRefreshFailure[] = []
    for (const addon of this.catalog.entries) {
      signal.throwIfAborted()
      const blender = addon.blender
      if (blender === undefined || !this.options.allowed(addon.id)) continue
      try {
        for (const part of this.storeParts(addon, blender, signal)) {
          if (!await exists(part.folder)) continue
          const source = await part.source()
          if (markedSha256(await readText(join(part.folder, STORE_MARKER))) === source.sha256) continue
          await this.storeFolder(part.folder, addon, source, part.check, signal)
        }
      } catch (error) {
        signal.throwIfAborted()
        failures.push({ addon, error })
      }
    }
    return failures
  }

  /** The folder of a Blender add-on's asset pack. */
  private assetsFolder(addon: GameAddon): string {
    return join(this.options.assetsDir, addon.id)
  }

  /**
   * Write the store index that Blender workers read to enable add-ons by id: each Blender add-on's module, kind, and
   * version, its setup script and asset folder as absolute paths, and `allowed: false` with the refusal `message` for
   * one that the user turned off, which workers then refuse to enable. The index names no catalog file: a worker runs
   * the setup script with its own Python, which cannot read the catalog where the Desktop app keeps it, inside
   * `app.asar`, so each setup script is first copied into the store's {@link STORE_SETUP_DIR}, like a store folder,
   * with a marker that names the SHA-256 of its path and bytes. The whole index is replaced, so a call also replaces an
   * index that names catalog files, as earlier versions wrote it. Calls write one after another, each with the switches
   * as they are when it starts, so the last call's index stays.
   * @param signal - cancellation while a copy waits for its folder's lock.
   */
  async writeStoreIndex(signal: AbortSignal): Promise<void> {
    const write = this.storeIndexWrites.then(() => this.storeIndex(signal))
    this.storeIndexWrites = write.catch(() => {
      // The caller of this write receives its failure; the next write starts regardless.
    })
    await write
  }

  private async storeIndex(signal: AbortSignal): Promise<void> {
    const addons: Record<string, StoreIndexEntry> = {}
    for (const addon of this.catalog.entries) {
      if (addon.blender === undefined) continue
      const setup = addon.blender.setup === undefined ? undefined : await this.storeSetup(addon, addon.blender.setup, signal)
      addons[addon.id] = {
        module: addon.blender.module,
        kind: addon.blender.kind,
        version: addon.version,
        ...setup === undefined ? {} : { setup },
        ...addon.assets === undefined ? {} : { assets: this.assetsFolder(addon) },
        ...this.options.allowed(addon.id) ? {} : { allowed: false as const, message: turnedOffMessage(addon) },
      }
    }
    await writeFileAtomic(join(this.options.blenderStore, STORE_INDEX), `${JSON.stringify({ format: 1, addons }, null, 2)}\n`, { mode: 0o644 })
  }

  /**
   * Copy a Blender add-on's setup script into its folder of the store's {@link STORE_SETUP_DIR}, unless that folder
   * already holds the script as the catalog has it.
   * @param addon - the catalog entry.
   * @param script - the setup script's file name in the entry's catalog folder.
   * @param signal - cancellation while the copy waits for its folder's lock.
   * @returns the absolute path of the copy.
   */
  private async storeSetup(addon: GameAddon, script: string, signal: AbortSignal): Promise<string> {
    const folder = join(this.options.blenderStore, STORE_SETUP_DIR, addon.id)
    const root = this.catalog.folder(addon.id)
    const data = addon.blender?.setupData
    const files = [script]
    if (data !== undefined) {
      for (const file of await catalogFiles(join(root, data))) files.push(`${data}/${file}`)
    }
    await this.storeFolder(folder, addon, await catalogFilesSource(root, files.sort()), () => undefined, signal)
    return join(folder, script)
  }

  /** An archive as the source of a store folder: it downloads only when the folder does not hold it yet. */
  private archiveSource(
    archive: { readonly url: string; readonly sha256: string; readonly bytes: number; readonly root: string },
    signal: AbortSignal,
  ): StoreSource {
    let local: LocalArchive | undefined
    return {
      sha256: archive.sha256,
      write: async (staging) => {
        local = await cachedArchive(archive, this.options.downloads, signal)
        return await unpackFolder(local.path, archive.root, staging, signal)
      },
      placed: async () => {
        // A downloaded archive leaves the cache once the store holds it; one the app ships stays in the app.
        if (local !== undefined && !local.bundled) await rm(local.path, { force: true })
      },
    }
  }

  /**
   * Fill a shared folder from its source once per content, under that folder's lock: a marker names the SHA-256 of
   * what the folder came from, a matching marker skips the work, and the source's `placed` step runs once the folder
   * holds it.
   */
  private async storeFolder(
    target: string,
    addon: GameAddon,
    source: StoreSource,
    check: (files: readonly string[]) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const parent = dirname(target)
    await mkdir(parent, { recursive: true })
    await withFileLock(target, async () => {
      if (markedSha256(await readText(join(target, STORE_MARKER))) === source.sha256) return
      const staging = join(parent, `.staging-${randomUUID()}`)
      const trash = join(parent, `.trash-${randomUUID()}`)
      let movedOld = false
      let placed = false
      try {
        check(await source.write(staging))
        signal.throwIfAborted()
        await writeFile(join(staging, STORE_MARKER), `${JSON.stringify({ id: addon.id, version: addon.version, sha256: source.sha256 })}\n`, { flag: 'wx' })
        if (await exists(target)) {
          await rename(target, trash)
          movedOld = true
        }
        await rename(staging, target)
        placed = true
      } catch (error) {
        // The version that was in place goes back when the new one could not take its place.
        if (movedOld && !placed) await rename(trash, target)
        throw error
      } finally {
        await rm(staging, { recursive: true, force: true })
        if (!movedOld || placed) await rm(trash, { recursive: true, force: true })
      }
      await source.placed?.()
    }, { signal, waitMs: 120_000 })
  }

  /**
   * Copy the files of one catalog overlay folder into an unpacked add-on folder, keeping their relative paths.
   * @throws {GameAddonError} when a file would replace one that the archive put there.
   */
  private async addOverlay(addon: GameAddon, overlay: string, target: string, signal: AbortSignal): Promise<void> {
    const source = join(this.catalog.dir, ...overlay.split('/'))
    for (const file of await overlayFiles(source)) {
      signal.throwIfAborted()
      const destination = join(target, ...file.split('/'))
      await mkdir(dirname(destination), { recursive: true })
      try {
        await copyFile(join(source, ...file.split('/')), destination, constants.COPYFILE_EXCL)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        throw new GameAddonError(`The catalog file ${overlay}/${file} would replace a file of the ${addon.title} archive.`, 'GAME_ADDON_CATALOG_INVALID')
      }
    }
  }

  /**
   * The add-on's license text: the archive's license file, else a license file at the top of the installed folder,
   * else the standard text of its license with its copyright line.
   */
  private async licenseText(addon: GameAddon, archivePath: string, staging: string, files: readonly string[]): Promise<string | undefined> {
    const archive = addon.archive as NonNullable<GameAddon['archive']>
    if (archive.license !== undefined) return new TextDecoder().decode(await readArchiveFile(archivePath, archive.license))
    const top = files.find(file => !file.includes('/') && LICENSE_NAMES.test(file))
    return top === undefined ? standardLicenseText(addon.license, addon.copyright) : await readFile(join(staging, top), 'utf8')
  }

  /**
   * Enable an add-on's editor plugin and autoloads in `project.godot`, as the editor's plugin switch does.
   * @param project - `project.godot`.
   * @param addon - the catalog entry.
   */
  private enableInProject(project: ProjectFile, addon: GameAddon): void {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    if (godot.plugin !== undefined) project.enablePlugin(`res://addons/${godot.addonDir}/${godot.plugin}`)
    for (const autoload of godot.autoloads ?? []) {
      if (project.autoload(autoload.name) !== autoload.path) project.addAutoload(autoload.name, autoload.path)
    }
  }

  /**
   * Take an add-on's editor plugin, and each of its autoloads that still points to its script, out of `project.godot`.
   * @param project - `project.godot`.
   * @param addon - the catalog entry.
   */
  private disableInProject(project: ProjectFile, addon: GameAddon): void {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    if (godot.plugin !== undefined) project.disablePlugin(`res://addons/${godot.addonDir}/${godot.plugin}`)
    for (const autoload of godot.autoloads ?? []) {
      if (project.autoload(autoload.name) === autoload.path) project.remove('autoload', autoload.name)
    }
  }

  /**
   * Put back what `project.godot` lost of an add-on: its editor plugin, an autoload that is absent, and its settings as
   * {@link repairSettings} puts them back. Nothing that the project holds is rewritten.
   * @param project - `project.godot`.
   * @param addon - the catalog entry.
   * @returns the entries written again and the settings whose differing values stay.
   */
  private repairInProject(project: ProjectFile, addon: GameAddon): Repair {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    const restored: string[] = []
    if (godot.plugin !== undefined && project.enablePlugin(`res://addons/${godot.addonDir}/${godot.plugin}`)) restored.push('[editor_plugins] enabled')
    for (const autoload of godot.autoloads ?? []) {
      if (project.get('autoload', autoload.name) !== undefined) continue
      project.addAutoload(autoload.name, autoload.path)
      restored.push(`[autoload] ${autoload.name}`)
    }
    const settings = repairSettings(project, godot.settings ?? [])
    return { restored: [...restored, ...settings.restored], kept: settings.kept }
  }

  /**
   * What the installations of the other add-ons in a project wrote, which a change of one add-on's settings leaves as
   * it is.
   * @param presence - the presence of every catalog add-on in the project.
   * @param record - the project's record.
   * @param id - the add-on whose settings change.
   * @returns the settings of the others, as {@link writtenSettings} gives each one's.
   */
  private otherSettings(presence: ReadonlyMap<string, GameAddonPresence>, record: HeldRecord, id: string): WrittenSetting[] {
    return [...presence].filter(([other, state]) => other !== id && state.state !== 'absent').flatMap(([other]) => {
      const installed = record.entries.find(item => item.id === other)
      return writtenSettings(this.entry(other), installed, record.settings.get(other))
    })
  }

  /** Project files outside the add-on's folder that name its folder or its autoloads. */
  private async references(projectDir: string, addon: GameAddon, signal: AbortSignal): Promise<string[]> {
    const godot = addon.godot as NonNullable<GameAddon['godot']>
    const folderPrefix = `res://addons/${godot.addonDir}/`
    const names = (godot.autoloads ?? []).map(autoload => new RegExp(`\\b${autoload.name}\\b`, 'u'))
    const found: string[] = []
    let read = 0
    const visit = async (dir: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        if (isMissing(error)) return
        throw error
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
        if (found.length >= LISTED_ISSUES || read >= REFERENCE_SCAN_FILES) return
        signal.throwIfAborted()
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!SKIPPED_FOLDERS.has(entry.name) && path !== join(projectDir, 'addons', godot.addonDir)) await visit(path)
          continue
        }
        if (!entry.isFile() || !REFERENCE_FILES.test(entry.name) || path === join(projectDir, 'project.godot')) continue
        read += 1
        const text = await readText(path)
        if (text === undefined) continue
        const isScript = entry.name.endsWith('.gd') || entry.name.endsWith('.cs')
        if (text.includes(folderPrefix) || (isScript && names.some(name => name.test(text)))) {
          found.push(relative(projectDir, path).split(sep).join('/'))
        }
      }
    }
    await visit(projectDir)
    return found
  }
}

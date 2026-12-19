/**
 * The native extensions that desktop builds of player-hosted games and games with voice chat load:
 * `addons/wasd_native/`, which `wasdengine/voice-extensions/` builds and packages, holding webrtc-native for the lobbies
 * of player-hosted online play and TwoVoip for voice chat. The multiplayer setup copies the folder into such a game
 * from a local folder that holds it, or from the pinned archive, which it downloads once per digest into the plugin's
 * data folder and checks against that digest; a desktop export or a release adds it to such a game's project that
 * lacks it.
 * @module @deepseek-ai/dsh-wasd-plugins/src/native-extensions
 */
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { cp, lstat, mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { FILE_RETRY_MS, retryWhileHeld, swapFolder } from './held-files.ts'
import { linkedFolder, type MultiplayerConfig } from './multiplayer-project.ts'
import { writeWhole } from './state.ts'

/** The folder of the native extensions in a game. */
export const NATIVE_DIR = 'addons/wasd_native'

/** The extension files in {@link NATIVE_DIR}, which Godot loads. */
export const NATIVE_EXTENSIONS = ['twovoip.gdextension', 'webrtc.gdextension'] as const

/** Where the native extensions come from. */
export interface NativeExtensionsSource {
  /** A folder holding `addons/wasd_native/`, as `package.py` writes it; it wins over the archive. Empty for none. */
  readonly path: string
  /** Download address of the pinned archive. Empty for none. */
  readonly archiveUrl: string
  /** The archive's SHA-256, lowercase hexadecimal. */
  readonly sha256: string
}

/** A native extensions archive that cannot be used. */
export class NativeExtensionsError extends Error {
  override name = 'NativeExtensionsError'
}

/**
 * Finds the folder holding `addons/wasd_native/` ({@link nativeExtensionsFolder}), which it may download first.
 * @param signal - cancellation.
 * @returns the folder, or undefined when this WASD Engine has no native extensions to give.
 */
export type NativeExtensionsFinder = (signal: AbortSignal) => Promise<string | undefined>

/** A feature of a multiplayer game's desktop builds that needs the native extensions. */
export type NativeFeature = 'online play' | 'voice chat'

/** Whether a game got the native extensions, or why not, in words that follow "since". */
export type NativeExtensionsOutcome =
  | { readonly outcome: 'installed' }
  | { readonly outcome: 'unavailable'; readonly reason: string }

/** The native extensions that a multiplayer game's desktop builds lacked before an export, and whether the game got them. */
export interface LackedExtensions {
  /** What the builds need the extensions for. */
  readonly features: readonly NativeFeature[]
  /** Whether the project got them. */
  readonly added: NativeExtensionsOutcome
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    // A missing path is no folder.
    return false
  }
}

const SECTION_LINE = /^\s*\[([^\]\r\n]+)\]\s*$/u
const LIBRARY_LINE = /^\s*[^=;#\s[][^=]*?\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/u

/**
 * The library paths that a `.gdextension` file's `[libraries]` section names, one for each platform and build it loads
 * on: relative to the file's folder, or from the project's folder after `res://`.
 * @param text - the file's text.
 * @returns the paths as the file writes them.
 */
function libraryPaths(text: string): string[] {
  const paths: string[] = []
  let section = ''
  for (const line of text.split(/\r?\n/u)) {
    const header = SECTION_LINE.exec(line)
    if (header !== null) {
      section = (header[1] as string).trim()
      continue
    }
    const entry = section === 'libraries' ? LIBRARY_LINE.exec(line) : null
    if (entry !== null) paths.push((entry[1] as string).replace(/\\(.)/gu, '$1'))
  }
  return paths
}

/** Whether a library exists: a file, or for macOS a `.framework` folder. */
async function isLibrary(path: string): Promise<boolean> {
  try {
    const found = await stat(path)
    return path.endsWith('.framework') ? found.isDirectory() : found.isFile()
  } catch {
    // A missing library is one the extensions lack.
    return false
  }
}

/**
 * What a folder lacks of the native extensions: `addons/wasd_native/` with both extension files and every library that
 * their `[libraries]` sections name, without which Godot loads no extension on that library's platform.
 * @param folder - absolute folder holding `addons/`.
 * @returns the first thing it lacks, such as a library's path in the folder, or undefined when it lacks nothing.
 */
async function lackedExtensionPart(folder: string): Promise<string | undefined> {
  for (const file of NATIVE_EXTENSIONS) {
    const descriptor = `${NATIVE_DIR}/${file}`
    let text: string
    try {
      text = await readFile(join(folder, descriptor), 'utf8')
    } catch {
      // A missing extension file is one the folder lacks.
      return descriptor
    }
    const libraries = libraryPaths(text)
    if (libraries.length === 0) return `the libraries of ${descriptor}, which names none`
    for (const library of libraries) {
      const path = library.startsWith('res://') ? library.slice('res://'.length) : `${NATIVE_DIR}/${library}`
      if (!await isLibrary(join(folder, path))) return `${path}, which ${descriptor} names`
    }
  }
  return undefined
}

/** Whether a folder holds the native extensions ({@link lackedExtensionPart}). */
async function holdsExtensions(folder: string): Promise<boolean> {
  return await lackedExtensionPart(folder) === undefined
}

/**
 * The folder that holds `addons/wasd_native/` of the configured native extensions: the local folder, or the pinned
 * archive, downloaded into `<cacheDir>/<sha256>/` the first time and checked against its digest before it is unpacked.
 * A cache folder that lacks an extension file or a library one names, as one whose files were deleted in part, is
 * downloaded again in place.
 * @param source - the configured folder and archive.
 * @param cacheDir - absolute folder of the downloaded archives.
 * @param fetchUrl - HTTP client.
 * @param unpack - unpacks a ZIP file into an empty folder.
 * @param signal - cancellation.
 * @returns the folder, or undefined when neither a folder nor an archive is configured.
 * @throws {NativeExtensionsError} when the folder or the archive lacks an extension file or a library one names
 *   ({@link lackedExtensionPart}), the download fails, or its digest differs.
 */
export async function nativeExtensionsFolder(
  source: NativeExtensionsSource,
  cacheDir: string,
  fetchUrl: typeof fetch,
  unpack: (archive: string, folder: string, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (source.path !== '') {
    const lacked = await lackedExtensionPart(source.path)
    if (lacked !== undefined) throw new NativeExtensionsError(`${source.path} lacks ${lacked}`)
    return source.path
  }
  if (source.archiveUrl === '' || source.sha256 === '') return undefined
  const folder = join(cacheDir, source.sha256)
  if (await holdsExtensions(folder)) return folder
  await mkdir(cacheDir, { recursive: true })
  const id = randomUUID()
  const archive = join(cacheDir, `.download-${id}.zip`)
  const unpacked = join(cacheDir, `.unpack-${id}`)
  try {
    const response = await fetchUrl(source.archiveUrl, { signal })
    if (!response.ok || response.body === null) {
      await response.body?.cancel()
      throw new NativeExtensionsError(`the native extensions archive did not download (HTTP ${String(response.status)})`)
    }
    const hash = createHash('sha256')
    const digest = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk)
        done(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), digest, createWriteStream(archive, { flags: 'wx' }), { signal })
    const got = hash.digest('hex')
    if (got !== source.sha256) throw new NativeExtensionsError(`the native extensions archive has SHA-256 ${got}, not the pinned ${source.sha256}`)
    await mkdir(unpacked)
    await unpack(archive, unpacked, signal)
    const lacked = await lackedExtensionPart(unpacked)
    if (lacked !== undefined) throw new NativeExtensionsError(`the native extensions archive lacks ${lacked}`)
    try {
      await rename(unpacked, folder)
    } catch {
      // Another setup unpacked the same archive meanwhile; its folder serves both.
      if (await holdsExtensions(folder)) return folder
      // A folder that lacks the extensions, as one whose files were deleted in part, gives way to this one.
      await rm(folder, { recursive: true, force: true })
      try {
        await rename(unpacked, folder)
      } catch (error) {
        if (!await holdsExtensions(folder)) throw error
      }
    }
    return folder
  } finally {
    await rm(archive, { force: true })
    await rm(unpacked, { recursive: true, force: true })
  }
}

/**
 * Put the native extensions into a project: `addons/wasd_native/` replaces the project's copy, which only WASD Engine
 * writes, and `.godot/extension_list.cfg` names the extension files, as Godot's editor writes it when it finds them, so
 * that a run before the next import loads them too. The project's copy moves aside first and comes back when the new
 * copy cannot take its place, and renames that the system refuses for a moment run again. Nothing is written through
 * `addons/` when it is a link leading outside the project, as to a folder that several projects share.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param folder - a folder holding `addons/wasd_native/` ({@link nativeExtensionsFolder}).
 * @throws {NativeExtensionsError} before anything changes when the project's `addons/wasd_native` is a link, or its
 *   `addons/` a link leading outside the project or to no folder ({@link linkedFolder}).
 */
export async function installNativeExtensions(projectDir: string, folder: string): Promise<void> {
  const linked = await linkedFolder(projectDir, NATIVE_DIR)
  if (linked !== undefined) {
    const where = linked.outside
      ? `that leads outside it, to ${linked.target}, where the extensions would change for every project that links there`
      : `to ${linked.target}, where no folder exists`
    throw new NativeExtensionsError(`the project's ${linked.folder} folder is a link ${where}`)
  }
  const target = join(projectDir, NATIVE_DIR)
  const existing = await lstat(target).catch(() => undefined)
  if (existing?.isSymbolicLink() === true) throw new NativeExtensionsError(`${NATIVE_DIR} in the project is a link, which the setup leaves as it is`)
  const incoming = join(projectDir, 'addons', `.wasd_native-${randomUUID()}`)
  const outgoing = `${incoming}-old`
  await mkdir(join(projectDir, 'addons'), { recursive: true })
  let replaced = false
  try {
    await cp(join(folder, NATIVE_DIR), incoming, { recursive: true })
    replaced = await swapFolder(incoming, target, outgoing, FILE_RETRY_MS)
  } finally {
    await rm(incoming, { recursive: true, force: true })
  }
  if (replaced) {
    try {
      await retryWhileHeld(() => rm(outgoing, { recursive: true, force: true }), FILE_RETRY_MS)
    } catch (_stillHeld) {
      // The former copy stays in a hidden folder, which Godot ignores.
    }
  }
  const listFile = join(projectDir, '.godot', 'extension_list.cfg')
  if (!await isDirectory(join(projectDir, '.godot'))) return
  const listed = (await readFile(listFile, 'utf8').catch(() => '')).split(/\r?\n/u).filter(line => line.trim() !== '')
  const wanted = NATIVE_EXTENSIONS.map(file => `res://${NATIVE_DIR}/${file}`).filter(path => !listed.includes(path))
  if (wanted.length > 0) await writeWhole(listFile, `${[...listed, ...wanted].join('\n')}\n`)
}

/**
 * The features of a multiplayer game's desktop builds that need the native extensions: the online play of a
 * player-hosted game, whose lobbies connect players through webrtc-native, and voice chat, which TwoVoip gives.
 * @param mode - the game's multiplayer mode.
 * @param voice - the game's voice chat mode, or `''` for none.
 * @returns the features, online play first; none for a dedicated game without voice chat.
 */
export function nativeFeatures(mode: MultiplayerConfig['mode'], voice: string): NativeFeature[] {
  return [...mode === 'player_hosted' ? ['online play' as const] : [], ...voice === '' ? [] : ['voice chat' as const]]
}

/**
 * Put this WASD Engine's native extensions into a project, in place of its copy ({@link installNativeExtensions}).
 * @param projectDir - absolute folder holding `project.godot`.
 * @param find - finds the extensions' folder; absent, the project gets none.
 * @param signal - cancellation.
 * @returns whether the project got them, or why not.
 * @throws the signal's reason once it aborts.
 */
export async function putNativeExtensions(
  projectDir: string, find: NativeExtensionsFinder | undefined, signal: AbortSignal,
): Promise<NativeExtensionsOutcome> {
  try {
    const folder = await find?.(signal)
    if (folder === undefined) return { outcome: 'unavailable', reason: 'this WASD Engine has no native extensions to install' }
    await installNativeExtensions(projectDir, folder)
    return { outcome: 'installed' }
  } catch (error) {
    signal.throwIfAborted()
    return { outcome: 'unavailable', reason: (error as Error).message }
  }
}

/**
 * Give a multiplayer game's project the native extensions that its desktop builds need when it lacks them, before a
 * desktop export.
 * @param projectDir - absolute folder holding `project.godot`.
 * @param config - the game's multiplayer settings; undefined for a game without multiplayer, whose builds need none.
 * @param find - finds the extensions' folder.
 * @param signal - cancellation.
 * @returns what the builds need them for and whether the project got them; undefined when the builds need none or the
 *   project holds both extension files and the libraries they name.
 * @throws the signal's reason once it aborts.
 */
export async function addLackedExtensions(
  projectDir: string, config: Pick<MultiplayerConfig, 'mode' | 'voice'> | undefined, find: NativeExtensionsFinder, signal: AbortSignal,
): Promise<LackedExtensions | undefined> {
  const features = config === undefined ? [] : nativeFeatures(config.mode, config.voice ?? '')
  if (features.length === 0 || await holdsExtensions(projectDir)) return undefined
  return { features, added: await putNativeExtensions(projectDir, find, signal) }
}

/**
 * What a result says of the native extensions that a game's desktop builds lacked before their export.
 * @param lacked - what the builds need them for, and whether the project got them.
 * @returns the note.
 */
export function lackedExtensionsNote(lacked: LackedExtensions): string {
  return lacked.added.outcome === 'installed'
    ? `The project lacked the native extensions that desktop builds of this game need for ${lacked.features.join(' and ')}, so they were added to ${NATIVE_DIR} before the export.`
    : missingExtensionsNote(lacked.features, lacked.added.reason)
}

/**
 * What a result says of a game's desktop builds without the native extensions.
 * @param features - what the builds lack.
 * @param reason - why the game has no extensions, in words that follow "since".
 * @returns the note.
 */
export function missingExtensionsNote(features: readonly NativeFeature[], reason: string): string {
  return `Desktop builds of this game get no ${features.join(' or ')} for now, since ${reason}; Web builds have ${features.length === 1 ? 'it' : 'them'}.`
}

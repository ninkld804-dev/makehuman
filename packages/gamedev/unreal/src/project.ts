/**
 * Unreal projects on disk: finding the one a call names, what starting it needs to know, and which of its files changed
 * since its game started.
 * @module @deepseek-ai/dsh-unreal/src/project
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { argumentError, UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, isNodeErrno, listFolder } from './files.ts'

/** An Unreal project. */
export interface UnrealProject {
  /** The folder that holds the project file. */
  readonly dir: string
  /** The absolute `.uproject` file. */
  readonly file: string
  /** The project's name: its file's name without the extension. */
  readonly name: string
  /** The map its game opens, such as `/Game/Maps/Level1`; absent when the project names none. */
  readonly map?: string
  /** The build target of its editor, such as `MyGameEditor`; absent for a project without C++ code. */
  readonly editorTarget?: string
}

/** Folders that Unreal, WASD Engine, or other tools write, which hold no part of a game and may hold very many files. */
const GENERATED = new Set(['Binaries', 'DerivedDataCache', 'Intermediate', 'Saved', 'node_modules'])

/** How many folders deep below the searched one a project may lie. */
const SEARCH_DEPTH = 3

/** Largest source file whose log categories are read. */
const SOURCE_BYTES = 1024 * 1024

/** The section of `DefaultEngine.ini` that names the project's maps. */
const MAPS_SECTION = '[/script/enginesettings.gamemapssettings]'

/** A declaration of a log category in C++. */
const LOG_CATEGORY = /\b(?:DECLARE_LOG_CATEGORY_(?:EXTERN|CLASS)|DEFINE_LOG_CATEGORY_STATIC)\(\s*(\w+)/gu

function isGameFolder(name: string): boolean {
  return !name.startsWith('.') && !GENERATED.has(name)
}

/**
 * Find the project in a folder: the nearest `.uproject` file, at most {@link SEARCH_DEPTH} folders down.
 * @param folder - absolute folder.
 * @param signal - cancellation.
 * @returns the absolute project file, or undefined when there is none.
 */
export async function findProjectFile(folder: string, signal: AbortSignal): Promise<string | undefined> {
  let level = [folder]
  for (let depth = 0; depth <= SEARCH_DEPTH; depth++) {
    const next: string[] = []
    for (const directory of level) {
      const entries = await listFolder(directory)
      signal.throwIfAborted()
      const file = entries.find(entry => entry.isFile() && entry.name.endsWith('.uproject'))
      if (file !== undefined) return join(directory, file.name)
      for (const entry of entries) if (entry.isDirectory() && isGameFolder(entry.name)) next.push(join(directory, entry.name))
    }
    level = next
  }
  return undefined
}

/** Read a file that may be absent. */
async function readOptional(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT')) return ''
    throw error
  }
}

/** The map that the project's settings name for its game. */
function defaultMap(settings: string): string | undefined {
  let section = ''
  let map: string | undefined
  for (const line of settings.split(/\r?\n/u).map(text => text.trim())) {
    if (line.startsWith('[')) section = line.toLowerCase()
    // The value is the map's package, `/Game/Maps/Level1`, with or without the object in it, `.Level1`.
    else if (section === MAPS_SECTION) map = /^GameDefaultMap=([^.]+)/u.exec(line)?.[1] ?? map
  }
  return map
}

/**
 * Read a project.
 * @param file - absolute `.uproject` file.
 * @returns the project.
 */
export async function readProject(file: string): Promise<UnrealProject> {
  const dir = dirname(file)
  const map = defaultMap(await readOptional(join(dir, 'Config', 'DefaultEngine.ini')))
  const target = (await listFolder(join(dir, 'Source'))).find(entry => entry.name.endsWith('Editor.Target.cs'))
  return {
    dir,
    file,
    name: basename(file, '.uproject'),
    ...map === undefined ? {} : { map },
    ...target === undefined ? {} : { editorTarget: basename(target.name, '.Target.cs') },
  }
}

/**
 * Find and read the project that a call names.
 * @param workingDirectory - the Session's absolute folder.
 * @param requested - the project's folder or file, relative to the working directory; undefined searches that directory.
 * @param signal - cancellation.
 * @returns the project.
 * @throws {UnrealError} `UNREAL_PROJECT` when there is none.
 */
export async function resolveProject(workingDirectory: string, requested: string | undefined, signal: AbortSignal): Promise<UnrealProject> {
  const path = requested === undefined ? workingDirectory : resolve(workingDirectory, requested)
  const file = path.endsWith('.uproject') && await exists(path, 'file') ? path : await findProjectFile(path, signal)
  if (file === undefined) {
    throw new UnrealError(`No .uproject file in ${path} or up to ${SEARCH_DEPTH} folders below it. Create the project with unreal_project, or pass its folder as project.`, UNREAL_ERROR.project)
  }
  return await readProject(file)
}

/** The path of a file below a folder, with `/` between its parts on every system, as Unreal names its content. */
function pathBelow(folder: string, path: string): string {
  return relative(folder, path).split(sep).join('/')
}

/** Visit every file of a folder and the folders below it that belong to the game. */
async function visitFiles(folder: string, signal: AbortSignal, visit: (path: string) => Promise<void>): Promise<void> {
  for (const entry of await listFolder(folder)) {
    signal.throwIfAborted()
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      if (isGameFolder(entry.name)) await visitFiles(path, signal, visit)
    } else if (entry.isFile() && !entry.name.startsWith('.')) await visit(path)
  }
}

/**
 * The maps of a project's own content.
 * @param folder - the project's absolute folder.
 * @param signal - cancellation.
 * @returns their package names, such as `/Game/Maps/Level1`, in name order.
 */
export async function projectMaps(folder: string, signal: AbortSignal): Promise<string[]> {
  const content = join(folder, 'Content')
  const maps: string[] = []
  await visitFiles(content, signal, (path) => {
    if (path.endsWith('.umap')) maps.push(`/Game/${pathBelow(content, path).slice(0, -'.umap'.length)}`)
    return Promise.resolve()
  })
  return maps
}

/**
 * The log categories that the project's own C++ code declares, whose messages belong to the game's log.
 * @param project - the project.
 * @param signal - cancellation.
 * @returns the categories, such as `LogMyGame`.
 */
export async function projectLogCategories(project: UnrealProject, signal: AbortSignal): Promise<string[]> {
  const categories = new Set<string>()
  if (project.editorTarget === undefined) return []
  await visitFiles(join(project.dir, 'Source'), signal, async (path) => {
    if (!/\.(?:h|cpp)$/u.test(path) || (await stat(path)).size > SOURCE_BYTES) return
    for (const match of (await readFile(path, 'utf8')).matchAll(LOG_CATEGORY)) categories.add(match[1] as string)
  })
  return [...categories]
}

/** Whether a file changed after a time; one that went away since it was listed, such as a temporary one, did not. */
async function changedSince(path: string, since: number): Promise<boolean> {
  try {
    return (await stat(path)).mtimeMs > since
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT')) return false
    throw error
  }
}

/**
 * The project's files that changed after a time, such as since its game started.
 * @param project - the project.
 * @param since - milliseconds since the epoch.
 * @param signal - cancellation.
 * @returns the files relative to the project's folder, in name order.
 */
export async function changedFiles(project: UnrealProject, since: number, signal: AbortSignal): Promise<string[]> {
  const changed: string[] = []
  await visitFiles(project.dir, signal, async (path) => {
    if (await changedSince(path, since)) changed.push(pathBelow(project.dir, path))
  })
  return changed
}

/**
 * Whether a file that Unreal reads only as it starts changed after a time: the project file, its settings, its code,
 * or those of its plugins.
 * @param project - the project.
 * @param since - milliseconds since the epoch.
 * @param signal - cancellation.
 * @returns true when one did.
 */
export async function startFilesChanged(project: UnrealProject, since: number, signal: AbortSignal): Promise<boolean> {
  let changed = await changedSince(project.file, since)
  const look = async (path: string): Promise<void> => { changed ||= await changedSince(path, since) }
  for (const folder of ['Config', 'Source']) await visitFiles(join(project.dir, folder), signal, look)
  await visitFiles(join(project.dir, 'Plugins'), signal, async (path) => {
    if (path.endsWith('.uplugin') || /[\\/](?:Config|Source)[\\/]/u.test(path)) await look(path)
  })
  return changed
}

/** A map's package name: the game's own content or the engine's, without spaces, dots, or options. */
const MAP_NAME = /^\/[A-Za-z0-9_]+(?:\/[A-Za-z0-9_-]+)+$/u

/**
 * Check the map that a call names.
 * @param map - the map as the call gives it: a package name such as `/Game/Maps/Level1`.
 * @returns the map.
 * @throws {UnrealError} `UNREAL_ARGUMENT` for anything else.
 */
export function checkMap(map: string): string {
  if (!MAP_NAME.test(map)) throw argumentError(`map must be a map's package name such as /Game/Maps/Level1, not ${JSON.stringify(map)}.`)
  return map
}

/**
 * Finding the Unreal Engine that the user installed from Epic Games, and what an engine is, also WASD Engine's own
 * build of it (`own-build.ts`).
 * @module @deepseek-ai/dsh-unreal/src/engine
 */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isNodeErrno, parseJson } from './files.ts'
import type { UnrealPlatform } from './platform.ts'

/** What WASD Engine's own build of Unreal Engine holds, as its `runtime.json` lists it. */
export interface OwnBuild {
  /** The build's version, such as `5.9.0-wasd.1`. */
  readonly release: string
  /** Every plugin of the build, by name. */
  readonly plugins: ReadonlySet<string>
  /** The plugins of the build with code that games load. */
  readonly runtimePlugins: ReadonlySet<string>
  /** The plugins whose code a packaged game's program holds; a game can use no other plugin with code for games. */
  readonly gamePlugins: ReadonlySet<string>
  /** The plugins of the game program whose shaders every game must bring, so that packaging turns them on while it cooks. */
  readonly shaderPlugins: readonly string[]
  /**
   * The answers to Unreal's questions about Xcode, which nothing in the build needs, for each way of handing shaders
   * to the graphics processor: absolute `Developer` folders, which `DEVELOPER_DIR` names.
   */
  readonly developerDirs: { readonly Libraries: string; readonly Source: string }
}

/** An installed Unreal Engine. */
export interface UnrealEngine {
  /** The kind of computer that it runs on. */
  readonly platform: UnrealPlatform
  /** The folder that holds `Engine`, such as `/Users/Shared/Epic Games/UE_5.9`. */
  readonly root: string
  /** The release, such as `5.9.0`. */
  readonly version: string
  /** Epic's id of the build, which every compiled plugin must match; an update of Unreal changes it. */
  readonly build: string
  /** What WASD Engine's own build holds; undefined for an engine that the user installed. */
  readonly own?: OwnBuild
}

/** Which engine to look for. */
export interface EngineSearch {
  /** The release, `major.minor`. */
  readonly version: string
  /** The folder that holds `Engine`; empty searches where Epic's launchers install it. */
  readonly root: string
}

/** What a search found: a usable engine, one that Epic's launcher still installs, or nothing. */
export type EngineFound = { readonly engine: UnrealEngine } | 'installing' | undefined

/** A folder that a launcher names, and whether its installation finished. */
interface Candidate {
  readonly root: string
  readonly complete: boolean
}

/** Read a file that may be absent, or that the user or a program that has it open may keep from being read. */
async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EBUSY')) return undefined
    throw error
  }
}

/** Parse JSON that another program wrote; undefined for text that is no JSON object. */
function parseObject(text: string): Readonly<Record<string, unknown>> | undefined {
  const value = parseJson(text)
  return typeof value === 'object' && value !== null ? value as Readonly<Record<string, unknown>> : undefined
}

/** The engine installations in the current launcher's log, whose last line about an installation counts. */
function launcherLogCandidates(text: string, artifact: string): Candidate[] {
  const installations = new Map<string, Candidate | undefined>()
  for (const line of text.split('\n')) {
    const entry = parseObject(line)
    if (entry === undefined || typeof entry.installationId !== 'string') continue
    const { dir, artifactId, deleted, complete, parentInstallationId } = entry
    // An installation with a parent is a part of an engine, such as its source code.
    const engine = typeof dir === 'string' && artifactId === artifact && deleted !== true && (parentInstallationId ?? '') === ''
    installations.set(entry.installationId, engine ? { root: dir, complete: complete === true } : undefined)
  }
  return [...installations.values()].filter(candidate => candidate !== undefined)
}

/** The engine installations in the earlier launcher's list, which names finished ones alone. */
function launcherListCandidates(text: string, artifact: string): Candidate[] {
  const list = parseObject(text)?.InstallationList
  if (!Array.isArray(list)) return []
  return list.flatMap((item: unknown): Candidate[] => {
    const { AppName, InstallLocation } = item as { readonly AppName?: unknown; readonly InstallLocation?: unknown }
    return AppName === artifact && typeof InstallLocation === 'string' ? [{ root: InstallLocation, complete: true }] : []
  })
}

/** Whether two paths name one folder; neither macOS nor Windows tells names apart by their case alone. */
function sameFolder(one: string, other: string): boolean {
  return resolve(one).toLowerCase() === resolve(other).toLowerCase()
}

/**
 * Read an engine folder.
 * @param root - the folder that holds `Engine`.
 * @param version - the release it must be, `major.minor`.
 * @param platform - the kind of computer that it must run on.
 * @returns the engine, or undefined when the folder holds no such engine.
 */
async function readEngine(root: string, version: string, platform: UnrealPlatform): Promise<UnrealEngine | undefined> {
  // This file names the build of the editor's own modules; an installation writes it with the editor.
  const text = await readText(join(root, 'Engine', 'Binaries', platform.name, 'UnrealEditor.version'))
  const { MajorVersion, MinorVersion, PatchVersion, BuildId } = (text === undefined ? undefined : parseObject(text)) ?? {}
  if (`${String(MajorVersion)}.${String(MinorVersion)}` !== version || typeof BuildId !== 'string') return undefined
  return { platform, root, version: `${version}.${typeof PatchVersion === 'number' ? PatchVersion : 0}`, build: BuildId }
}

/**
 * Find the installed engine: in the configured folder alone when one is set, else where Epic's launchers say they
 * installed it, else in their usual folder.
 * @param search - the release and its folder, if one is set.
 * @param platform - the kind of computer, which knows the files of Epic's launchers and their usual folder.
 * @returns the engine, `installing` while Epic's launcher still installs it, or undefined.
 */
export async function findEngine(search: EngineSearch, platform: UnrealPlatform): Promise<EngineFound> {
  const { version, root } = search
  const artifact = `UE_${version}`
  if (root !== '') {
    const engine = await readEngine(root, version, platform)
    return engine === undefined ? undefined : { engine }
  }
  const [log, previousLog, list] = await Promise.all([...platform.launcherLogs, platform.launcherList].map(readText))
  const candidates = [
    ...launcherLogCandidates(log ?? previousLog ?? '', artifact),
    ...launcherListCandidates(list ?? '', artifact),
  ]
  const usual = join(platform.installFolder, artifact)
  if (!candidates.some(candidate => sameFolder(candidate.root, usual))) candidates.push({ root: usual, complete: true })
  for (const candidate of candidates) {
    if (!candidate.complete) continue
    const engine = await readEngine(candidate.root, version, platform)
    if (engine !== undefined) return { engine }
  }
  return candidates.some(candidate => !candidate.complete) ? 'installing' : undefined
}

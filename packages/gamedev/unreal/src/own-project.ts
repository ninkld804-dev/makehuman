/**
 * What a project may use with WASD Engine's own build of Unreal Engine, which has no compilers and only some of Epic's
 * plugins: no C++ code, only plugins of the build or of the project, and in a packaged game only plugins whose code the
 * build's game program holds. Unreal waits forever, instead of ending, at a plugin that is missing, so every editor,
 * game, and packaging of the build checks its project first.
 * @module @deepseek-ai/dsh-unreal/src/own-project
 */
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { TOOLS_NAME } from './developer-tools.ts'
import type { OwnBuild, UnrealEngine } from './engine.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { listFolder } from './files.ts'
import type { UnrealProject } from './project.ts'

/** A plugin that a project names, with the computers and programs that load it. */
const PluginReference = z.looseObject({
  Name: z.string(),
  Enabled: z.boolean().default(true),
  Optional: z.boolean().default(false),
  PlatformAllowList: z.array(z.string()).default([]),
  PlatformDenyList: z.array(z.string()).default([]),
  HasExplicitPlatforms: z.boolean().default(false),
  TargetAllowList: z.array(z.string()).default([]),
  TargetDenyList: z.array(z.string()).default([]),
})

type PluginReference = z.infer<typeof PluginReference>

/** The parts of a `.uproject` or `.uplugin` file that these checks read. */
const Descriptor = z.looseObject({
  Modules: z.array(z.looseObject({ Name: z.string() })).optional(),
  Plugins: z.array(PluginReference).default([]),
})

/** Folders of a project's plugins that hold no plugin of their own. */
const SKIPPED = new Set(['Binaries', 'Content', 'Intermediate', 'Resources', 'Saved', 'Source'])

/** How deep below `Plugins` a project's plugin may lie. */
const PLUGIN_DEPTH = 4

/**
 * Read a file that Unreal's tools wrote, which may start with a byte order mark and hold commas before a closing bracket.
 * @param path - absolute `.uproject` or `.uplugin` file.
 * @returns the parts that the checks read.
 * @throws {UnrealError} `UNREAL_PROJECT` for a file that is not such JSON.
 */
async function readDescriptor(path: string): Promise<z.infer<typeof Descriptor>> {
  const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/u, '').replace(/,(\s*[}\]])/gu, '$1')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new UnrealError(`${path} is not valid JSON.`, UNREAL_ERROR.project, { cause: error })
  }
  const parsed = Descriptor.safeParse(value)
  if (!parsed.success) throw new UnrealError(`${path} is not a valid Unreal file: ${z.prettifyError(parsed.error)}`, UNREAL_ERROR.project)
  return parsed.data
}

/** The project's own plugins, by name, each with whether it has C++ modules. */
async function projectPlugins(folder: string, depth = 0): Promise<Map<string, boolean>> {
  const found = new Map<string, boolean>()
  for (const entry of await listFolder(folder)) {
    const path = join(folder, entry.name)
    if (entry.isFile() && entry.name.endsWith('.uplugin')) found.set(basename(entry.name, '.uplugin'), ((await readDescriptor(path)).Modules?.length ?? 0) > 0)
    else if (entry.isDirectory() && depth < PLUGIN_DEPTH && !SKIPPED.has(entry.name)) {
      for (const [name, code] of await projectPlugins(path, depth + 1)) found.set(name, code)
    }
  }
  return found
}

/**
 * Whether a kind of program on a system loads a plugin that a project names: its lists of systems and of kinds of
 * programs leave that one in.
 */
function loads(entry: PluginReference, system: string, program: 'Editor' | 'Game'): boolean {
  const { PlatformAllowList: systems, TargetAllowList: programs } = entry
  if ((systems.length > 0 || entry.HasExplicitPlatforms) && !systems.includes(system)) return false
  return !entry.PlatformDenyList.includes(system) && (programs.length === 0 || programs.includes(program))
    && !entry.TargetDenyList.includes(program)
}

/**
 * Say what the user installs to make games with C++ or plugins that WASD Engine's own build lacks.
 * @param engine - the build.
 * @returns such as `Unreal Engine 5.9 from Epic Games and Xcode`.
 */
export function userInstalls(engine: UnrealEngine): string {
  return `Unreal Engine ${engine.version.split('.').slice(0, 2).join('.')} from Epic Games and ${TOOLS_NAME[engine.platform.developerTools.need]}`
}

/** What the user installs to use what the build lacks. */
function instead(engine: UnrealEngine): string {
  return `install ${userInstalls(engine)}, which WASD Engine then uses instead`
}

/**
 * Refuse a project that needs more than WASD Engine's own build of Unreal Engine has, before Unreal starts for it.
 * @param engine - the build.
 * @param own - what it holds.
 * @param project - the project.
 * @param use - `edit` for the editor and the Game tab, `package` for a packaged game, whose program holds less.
 * @throws {UnrealError} `UNREAL_PROJECT` that names what the project needs and what the user can do.
 */
export async function checkOwnBuildProject(engine: UnrealEngine, own: OwnBuild, project: UnrealProject, use: 'edit' | 'package'): Promise<void> {
  const descriptor = await readDescriptor(project.file)
  const plugins = await projectPlugins(join(project.dir, 'Plugins'))
  const file = basename(project.file)
  if (project.editorTarget !== undefined || (descriptor.Modules?.length ?? 0) > 0 || [...plugins.values()].includes(true)) {
    throw new UnrealError(`${project.name} has C++ code, which WASD Engine's own build of Unreal Engine cannot compile, since it comes without compilers. `
      + `Make the game with Blueprints alone, or ${instead(engine)}.`, UNREAL_ERROR.project)
  }
  if (descriptor.Modules !== undefined && use === 'package') {
    throw new UnrealError(`${file} holds an empty "Modules" list, which makes Unreal's packaging look for C++ code. Remove that list from it.`, UNREAL_ERROR.project)
  }
  const system = engine.platform.name
  for (const entry of descriptor.Plugins) {
    if (!entry.Enabled || entry.Optional || plugins.has(entry.Name)) continue
    if (loads(entry, system, 'Editor') && !own.plugins.has(entry.Name)) {
      throw new UnrealError(`${file} turns on the plugin ${entry.Name}, which WASD Engine's own build of Unreal Engine does not have. `
        + `Turn it off in the project's plugin list, or ${instead(engine)}.`, UNREAL_ERROR.project)
    }
    if (use === 'package' && loads(entry, system, 'Game') && own.runtimePlugins.has(entry.Name) && !own.gamePlugins.has(entry.Name)) {
      throw new UnrealError(`${file} turns on the plugin ${entry.Name}, whose code is not in the games that WASD Engine's own build of Unreal Engine `
        + `packages. Turn it off to package the game, or ${instead(engine)}.`, UNREAL_ERROR.project)
    }
  }
}

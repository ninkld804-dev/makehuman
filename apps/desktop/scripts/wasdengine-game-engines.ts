/**
 * Keep game engines out of the Desktop app (fork-owned; `wasdengine/FORK.md` lists the fork changes). The app ships no
 * part of one: the Godot plugin downloads the LibGodot runtime and the Web export template after the user picks Godot,
 * and the Unreal plugin works with the Unreal Engine that the user installed, or downloads WASD Engine's own build of
 * it once the user accepted Epic's license. The plugin packages of a source checkout
 * may hold such files in git-ignored folders, so `prepare-dsh.ts` leaves the folders that {@link gameEngineFolder}
 * finds out of the tree it copies, and its `runtime:game-engines` step, which runs after every staging step, stops a
 * build whose tree holds one.
 *
 * `pnpm --filter @deepseek-ai/dsh-desktop exec tsx scripts/wasdengine-game-engines.ts <folder>` checks the packaged app
 * in a folder, with the files inside its `app.asar`, as `.github/workflows/wasd-desktop-windows.yml` does after it
 * packages one.
 */
import { readdir } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { readAsar, type Node } from 'app-builder-lib/out/asar/asar.js'

/** By plugin package, the start of the paths in it that hold a part of a game engine. */
const GAME_ENGINE_PATHS: ReadonlyMap<string, RegExp> = new Map([
  // The LibGodot runtime and the Web export template.
  ['@deepseek-ai/dsh-godot', /^(?:libgodot|templates)(?=\/|$)/u],
  // WASD Engine's own build of Unreal Engine, and what Unreal's build tool compiles beside the source of WASD Engine's
  // plugin for Unreal Engine.
  ['@deepseek-ai/dsh-unreal', /^(?:runtime|plugin\/(?:[^/]+\/)*?(?:Binaries|Intermediate))(?=\/|$)/u],
])

/**
 * Find the folder of a plugin package that holds a part of a game engine and contains a path.
 * @param path - Path relative to a `node_modules` folder, a prepared tree, or a packaged app, with `/` or `\`.
 * @returns The folder, relative to the same root and with `/`, or undefined when the path is in no such folder.
 */
export function gameEngineFolder(path: string): string | undefined {
  const parts = path.split(/[\\/]/u)
  const start = parts.lastIndexOf('node_modules') + 1
  const name = parts.slice(start, start + 2).join('/')
  const folder = GAME_ENGINE_PATHS.get(name)?.exec(parts.slice(start + 2).join('/'))?.[0]
  return folder === undefined ? undefined : [...parts.slice(0, start + 2), folder].join('/')
}

/** Every file and folder below `root`, relative to it; links are not followed. */
async function pathsBelow(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries.map(entry => relative(root, join(entry.parentPath, entry.name)))
}

/** Every file and folder that an archive's directory lists below `node`, whose own path is `path`. */
function archivedPaths(node: Node, path: string): string[] {
  return Object.entries(node.files ?? {}).flatMap(([name, child]) => [`${path}/${name}`, ...archivedPaths(child, `${path}/${name}`)])
}

function refuseGameEngines(root: string, paths: readonly string[]): void {
  const folders = [...new Set(paths.flatMap(path => gameEngineFolder(path) ?? []))]
  if (folders.length === 0) return
  throw new Error(`desktop runtime: the app ships no part of a game engine, but ${root} holds ${folders.join(', ')}. `
    + 'Remove the packaging step that puts it there; the app downloads Godot after the user picks it, and Unreal Engine once the user accepted Epic\'s license, or works with the one that the user installed.')
}

/**
 * Stop when a prepared dsh tree holds a part of a game engine.
 * @param dshRoot - Prepared dsh tree, after every staging step.
 * @throws When the tree holds one; the error names each folder.
 */
export async function assertNoGameEngine(dshRoot: string): Promise<void> {
  refuseGameEngines(dshRoot, await pathsBelow(dshRoot))
}

/**
 * Stop when a packaged app holds a part of a game engine, on disk or inside its `app.asar`.
 * @param app - Folder that holds the packaged app, such as electron-builder's `win-unpacked` or `mac-arm64`.
 * @throws When the app holds one, where the error names each folder, or the folder holds no `app.asar`.
 */
export async function assertNoGameEngineInApp(app: string): Promise<void> {
  const paths = await pathsBelow(app)
  const archives = paths.filter(path => basename(path) === 'app.asar')
  if (archives.length === 0) throw new Error(`desktop runtime: ${app} holds no packaged app: it has no app.asar`)
  const archived = await Promise.all(archives.map(async archive => archivedPaths((await readAsar(join(app, archive))).header, archive)))
  refuseGameEngines(app, [...paths, ...archived.flat()])
}

/**
 * Stop when a packaged app holds a Blender runtime, on disk or inside its `app.asar`: the Windows app downloads it on
 * first use, so a `dsh-blender/runtime` folder, a `bpy` package, or a runtime archive means the installer carries it again.
 * @param app - Folder that holds the packaged app, such as electron-builder's `win-unpacked`.
 * @throws When the app holds one, where the error names each path, or the folder holds no `app.asar`.
 */
export async function assertNoBlenderRuntimeInApp(app: string): Promise<void> {
  const paths = await pathsBelow(app)
  const archives = paths.filter(path => basename(path) === 'app.asar')
  if (archives.length === 0) throw new Error(`desktop runtime: ${app} holds no packaged app: it has no app.asar`)
  const archived = await Promise.all(archives.map(async archive => archivedPaths((await readAsar(join(app, archive))).header, archive)))
  const found = [...paths, ...archived.flat()].map(path => path.replaceAll('\\', '/')).filter(path => BLENDER_RUNTIME_PATH.test(path))
  if (found.length > 0) {
    throw new Error(`desktop runtime: the Windows app downloads the Blender runtime on first use, but ${app} holds ${[...new Set(found)].slice(0, 5).join(', ')}.`)
  }
}

/** A path of a Blender runtime: the plugin package's `runtime` folder, Blender's `bpy` package, or the runtime's Python program. */
const BLENDER_RUNTIME_PATH = /(?:@deepseek-ai\/dsh-blender\/runtime(?:\/|$)|site-packages\/bpy(?:\/|$)|blender-[^/]*-win32-x64\.tar\.gz$)/u

async function main(): Promise<void> {
  const folder = process.argv[2]
  if (folder === undefined) throw new Error('desktop runtime: name the folder of the packaged app to check')
  const app = resolve(folder)
  await assertNoGameEngineInApp(app)
  await assertNoBlenderRuntimeInApp(app)
  console.log(`desktop runtime: ${app} holds no part of a game engine and no Blender runtime`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()

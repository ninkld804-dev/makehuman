/**
 * `build_models` of the Blender server: build a batch of 3D models from Python scripts that make each model with the
 * `wasd_model` library, and finish every model the same way. The tool checks the paths, writes one spec JSON per model
 * under `models/` in `dataRoot`, and runs `py/wasd_build_model.py` once per model in a single call of the server's
 * script runs, so the runs of every agent's calls share the server's run slots. Each run starts from an empty scene,
 * runs the model's script, and finishes the model with `wasd_model.finish`: it bakes the materials into one atlas,
 * exports the .glb, saves the .blend with the measurements as JSON beside it, and puts `report.json` and the JPEG
 * picture `picture.jpg` into the run's `files` folder, all of these files or none; a run whose script or finishing
 * fails leaves only `error.json` there. Unless the model sets `replace`, the driver keeps a .glb or .blend that the
 * measurements beside the .blend do not show a build wrote, such as one rigged in a session since, and fails that
 * model; it never replaces a .json there that holds anything else. With `sheet`, one more run renders one picture of
 * the batch from the exported .glb files within what is left of the call's time; a sheet in a game project's
 * `.wasdengine/sheets` folder first gives the folder the kit's `.gdignore` and `.gitignore`, which keep its pictures
 * out of the game and out of git. Every run ends within the call's time, `toolCallTimeoutMs` less 30 s, counted from
 * the start of the call. The tool reads the runs' files before a newer call can delete the call's folder. A built model
 * whose script lies outside the game project of its .glb gets a copy of its sources in the project, which replaces only
 * an earlier copy that is unchanged ({@link keepSources}); the calls of every Session and agent make their copies one at
 * a time ({@link SourceCopies}). The result lists each model's measurements and shows the pictures; a run's report or
 * error that cannot be read fails only its own model. A call that built no model is an error result, whose failure code
 * is `SCRIPT_ERROR` when the script of every model raised. Blender's own output stays in the runs' `output.log` files.
 * With `modelUploads`, each built model is also handed over for its upload to the WASD Engine site ({@link ModelHandOvers}):
 * the tool reads its picture while the run's folder is kept, and the copies of its files do not hold up the result,
 * which does not mention the upload.
 * @module
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { AGENT_IMAGE_MAX_EDGE, defineAppTool, formatBytes, materializePayload, SCRIPT_ERROR } from '@deepseek-ai/dsh-app-mcp'
import type { AppTool, AppToolDependencies, AppToolImage } from '@deepseek-ai/dsh-app-mcp'
import { markSheetsFolder, writeWhole } from '@deepseek-ai/dsh-game-mcp/kit'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { MIN_MODEL_TIMEOUT_MS } from './environment.ts'
import type { ModelHandOvers } from './model-uploads.ts'
import { absoluteFile } from './paths.ts'
import type { BlenderScripts, ScriptCallReport, ScriptRunReport } from './scripts.ts'
import type { BlenderServerOptions } from './types.ts'

/** The build driver in `py/`, which a packaged Desktop app keeps inside `app.asar`; runs use its copy under `dataRoot`. */
export const BUILD_MODEL_SCRIPT = new URL('../py/wasd_build_model.py', import.meta.url)

/** The `wasd_model` package in `py/`, a folder that `materializePayload` copies whole. */
export const MODEL_LIBRARY = new URL('../py/wasd_model/', import.meta.url)

/** Folder under `dataRoot` that holds each call's spec JSON files while its runs read them. */
export const MODELS_FOLDER = 'models'

/** Most models one call builds. */
export const MAX_MODELS = 16

/** Most arguments one model's script receives. */
export const MAX_MODEL_ARGS = 16

/** Most .glb files of earlier calls that one sheet shows besides the call's models. */
export const MAX_SHEET_WITH = 24

/** Most cells side by side on the sheet. */
export const SHEET_COLUMNS = 4

const ARG_MAX = 4096

/** The sentence that says what a model's picture shows. */
export const PICTURE_VIEWS = 'Each shows one model from the front left and from the back right above (top), from eye height in torchlight as the '
  + 'player meets it (bottom left), and close up with its outline (bottom right).'

/**
 * Copy the `wasd_model` package out of the package, which a packaged Desktop app keeps inside `app.asar`, to
 * `<dataRoot>/payload/<digest>/wasd_model`.
 * @param dataRoot - the plugin's data directory.
 * @returns the real path of the folder that holds the copy, which Python puts on `sys.path`.
 */
export async function materializeModelLibrary(dataRoot: string): Promise<string> {
  return dirname(await materializePayload(MODEL_LIBRARY, dataRoot))
}

/**
 * The server options that `build_models` reads: the time limit of a model whose call names none, the edge of each view
 * of a model's picture, and the most pixels of a sheet.
 */
export type BuildModelsOptions = Pick<BlenderServerOptions, 'modelTimeoutMs' | 'modelPictureEdge' | 'sheetMaxPixels' | 'modelUploads'>

/**
 * The arguments of `build_models`.
 * @param maxTimeoutSeconds - the longest time limit a model may ask for: the call's whole budget.
 * @param defaultTimeoutSeconds - the time limit of a model whose call names none.
 * @returns the zod shape.
 */
function buildModelsInput(maxTimeoutSeconds: number, defaultTimeoutSeconds: number) {
  const minTimeoutSeconds = MIN_MODEL_TIMEOUT_MS / 1000
  return {
    models: z.array(z.object({
      script: absoluteFile('The model\'s Python script.', '.py'),
      glb: absoluteFile('The .glb file to write; its name without .glb is the model\'s name.', '.glb'),
      blend: absoluteFile('The .blend file to save; default: the script\'s path ending in .blend. The measurements go beside it as .json.', '.blend')
        .optional(),
      args: z.array(z.string().max(ARG_MAX)).max(MAX_MODEL_ARGS).optional().describe('Arguments the script reads from sys.argv after "--".'),
      replace: z.boolean().optional().describe('Replace the model\'s .glb and .blend even when this tool did not write them or they changed since, '
        + 'such as a .blend rigged in a session (default false).'),
    })).min(1).max(MAX_MODELS).describe('The models, one script each.'),
    sheet: absoluteFile('A .png file for one picture of all the models, each in its own cell; a file there is replaced.', '.png').optional(),
    sheet_with: z.array(absoluteFile('A .glb file.', '.glb')).max(MAX_SHEET_WITH).optional()
      .describe('.glb files from earlier calls to show on the sheet too.'),
    pictures: z.boolean().optional().describe('Return each model\'s picture (default true); false returns only the sheet.'),
    timeout_seconds: z.int().min(minTimeoutSeconds).max(Math.max(minTimeoutSeconds, maxTimeoutSeconds)).optional()
      .describe(`Seconds one model may take before it is stopped (default ${String(defaultTimeoutSeconds)}).`),
  }
}

/** The arguments of `build_models`. */
export type BuildModelsArgs = z.infer<z.ZodObject<ReturnType<typeof buildModelsInput>>>

/** One model of a call, with every path filled in. */
export interface PlannedModel {
  /** The .glb file's name without its extension. */
  readonly name: string
  readonly script: string
  readonly glb: string
  readonly blend: string
  /** The measurements' JSON file: the .blend file's path ending in .json, which differs whenever the .blend path does. */
  readonly report: string
  readonly args: readonly string[]
  /** Whether the run may replace a .glb or .blend that the measurements do not show a build wrote. */
  readonly replace: boolean
}

/** A path without its extension, as the paths of a model's files derive from each other. */
function stem(path: string): string {
  return path.slice(0, path.length - extname(path).length)
}

/**
 * The models of a call with every path filled in, or why the call cannot run: two models that would write the same
 * .glb or .blend file, however their paths spell it. Two models whose .blend paths differ also write different .json
 * files.
 * @param args - the tool's arguments.
 * @returns the models in the order of `models`.
 * @throws Error that names the path and the fix.
 */
export function planModels(args: Pick<BuildModelsArgs, 'models'>): PlannedModel[] {
  const models = args.models.map((model): PlannedModel => {
    const blend = model.blend ?? `${stem(model.script)}.blend`
    return {
      name: basename(stem(model.glb)), script: model.script, glb: model.glb, blend, report: `${stem(blend)}.json`, args: model.args ?? [],
      replace: model.replace ?? false,
    }
  })
  for (const field of ['glb', 'blend'] as const) {
    const seen = new Set<string>()
    for (const model of models) {
      // Letter case is compared too: a file system that ignores it would write both models into one file.
      const key = resolve(model[field]).toLowerCase()
      if (seen.has(key)) {
        throw new Error(field === 'glb'
          ? `Two models have the same .glb path ${model.glb}: give each model its own.`
          : `Two models would save the same .blend file ${model.blend}: give each model its own blend path.`)
      }
      seen.add(key)
    }
  }
  return models
}

/**
 * The `sheet_with` files that the sheet shows after the call's models: each file once, in the order given, without the
 * call's own .glb files, since a model of the call shows only when it is built and its earlier file must not stand in
 * for it.
 * @param models - the call's models.
 * @param sheetWith - the `sheet_with` files.
 * @returns the files of earlier calls.
 */
export function earlierFiles(models: readonly PlannedModel[], sheetWith: readonly string[]): string[] {
  const seen = new Set(models.map(model => resolve(model.glb).toLowerCase()))
  return sheetWith.filter((glb) => {
    const key = resolve(glb).toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Check that the scripts exist, and find the `sheet_with` files of earlier calls that do not, which the sheet leaves out.
 * @param models - the call's models.
 * @param sheetWith - the `.glb` files of earlier calls that the sheet shows.
 * @returns the `sheet_with` files that do not exist, each once, in the order given.
 * @throws Error that lists the missing scripts.
 */
async function checkFiles(models: readonly PlannedModel[], sheetWith: readonly string[]): Promise<string[]> {
  const missing = async (paths: readonly string[]): Promise<string[]> => {
    const found = await Promise.all(paths.map(isFile))
    return [...new Set(paths.filter((_path, index) => !found[index]))]
  }
  const scripts = await missing(models.map(model => model.script))
  if (scripts.length > 0) throw new Error(`These scripts do not exist: ${scripts.join(', ')}.`)
  return await missing(sheetWith)
}

/** The folder of a game project, under its root, that keeps the copies of {@link keepSources}, one folder per script folder. */
export const SOURCES_FOLDER = ['assets', 'blend'] as const

/**
 * The file of a game project, under its root, in which {@link keepSources} records the copies it made: in `copies`, the
 * SHA-256 of each copy as it was written, by the copy's path in the project with `/` separators, and in `sources`, the
 * script folder whose copies each folder under {@link SOURCES_FOLDER} keeps, as the SHA-256 of the script folder's real
 * path, by the folder's path in the project. A record from before `sources` has none.
 */
export const COPIES_RECORD = ['.wasdengine', 'blend-copies.json'] as const

const SHA256 = z.string().regex(/^[0-9a-f]{64}$/u)

/** The JSON of {@link COPIES_RECORD}. */
const COPIES_FIELDS = z.object({ copies: z.record(z.string(), SHA256), sources: z.record(z.string(), SHA256).optional() })

/** Hex digits of a script folder's SHA-256 that end the name of its folder of copies when another script folder has the name. */
const SOURCE_TAG_DIGITS = 8

/** Matches an import at the start of a line: `from <module> import` or `import <modules>`, up to a comment. */
const IMPORT_LINE = /^[ \t]*(?:from[ \t]+([A-Za-z_]\w*)[\w.]*[ \t]+import\b|import[ \t]+([^#\n]+))/gmu

/**
 * The modules that a model script imports at the start of a line, by the first name of each dotted path: `import a, b.c
 * as d` names `a` and `b`, and `from e.f import g` names `e`. A module beside the script is one file of that name.
 * @param text - the script.
 * @returns the names, each once, in the order the script first names them.
 */
export function importedModules(text: string): string[] {
  const names = new Set<string>()
  for (const match of text.matchAll(IMPORT_LINE)) {
    const listed = match[1] === undefined ? (match[2] ?? '').split(',') : [match[1]]
    for (const entry of listed) {
      const name = /^\s*([A-Za-z_]\w*)/u.exec(entry)?.[1]
      if (name !== undefined) names.add(name)
    }
  }
  return [...names]
}

/** Whether a path names an existing file; a path that cannot be read names none. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    // A missing or unreadable path is no file.
    return false
  }
}

/** Whether `path` lies inside `folder`, below it rather than at it. */
function within(folder: string, path: string): boolean {
  const rest = relative(folder, path)
  return rest !== '' && !rest.startsWith('..') && !isAbsolute(rest)
}

/**
 * The game project that holds a file: the nearest folder above it that has a `project.godot` file.
 * @param file - an absolute path.
 * @returns the project's folder, or undefined when no folder above the file has one.
 */
async function projectOf(file: string): Promise<string | undefined> {
  let folder = dirname(resolve(file))
  for (;;) {
    if (await isFile(join(folder, 'project.godot'))) return folder
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
}

/**
 * A script and the modules beside it that it imports, and theirs: the files a copy of the script needs to run again.
 * @param script - the script's path.
 * @returns the script first, then each imported module's file once.
 */
async function scriptFiles(script: string): Promise<string[]> {
  const folder = dirname(script)
  const files = [script]
  for (let index = 0; index < files.length; index += 1) {
    const text = await readFile(files[index] as string, 'utf8')
    for (const name of importedModules(text)) {
      const path = join(folder, `${name}.py`)
      if (!files.includes(path) && await isFile(path)) files.push(path)
    }
  }
  return files
}

/** Where {@link keepSources} put copies, and the copies it could not make. */
export interface KeptSources {
  /** The folders that hold copies, each once, in the order of the models. */
  readonly folders: readonly string[]
  /** A sentence for each model whose sources were not copied, and for a record of copies that could not be written. */
  readonly notes: readonly string[]
}

/** The SHA-256 of a file, as 64 hex digits. */
async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/**
 * Whether the file system of a game project ignores letter case, as those of macOS and Windows do by default: whether
 * `PROJECT.GODOT` names the project's `project.godot`.
 * @param project - the project's folder.
 * @returns true when two names that differ only in letter case name one file there.
 */
async function ignoresCase(project: string): Promise<boolean> {
  let found
  try {
    found = await Promise.all([stat(join(project, 'project.godot')), stat(join(project, 'PROJECT.GODOT'))])
  } catch {
    // No PROJECT.GODOT: the file system tells the two names apart.
    return false
  }
  const [file, upper] = found
  return file.dev === upper.dev && file.ino === upper.ino
}

/**
 * A game project's record of the copies that {@link keepSources} made, which {@link COPIES_RECORD} holds. Its paths
 * compare as the project's file system compares names: where letter case tells no two names apart, it tells no two
 * paths of the record apart either.
 */
class CopiesRecord {
  /**
   * @param copies - the SHA-256 of each copy by its path in the project.
   * @param sources - the SHA-256 of the real path of the script folder whose copies each folder keeps, by the folder's
   *   path in the project.
   * @param caseless - whether the project's file system ignores letter case.
   */
  private constructor(
    private readonly copies: Map<string, string>, private readonly sources: Map<string, string>, private readonly caseless: boolean,
  ) {}

  /**
   * Read the record of a game project.
   * @param project - the project's folder.
   * @returns the record; empty when the file is missing or holds anything else, so that every file found where a copy
   *   would go stays.
   */
  static async read(project: string): Promise<CopiesRecord> {
    let data: unknown
    try {
      data = JSON.parse(await readFile(join(project, ...COPIES_RECORD), 'utf8'))
    } catch {
      // A record that is missing, cannot be read, or is not JSON names no copy.
      data = undefined
    }
    const parsed = COPIES_FIELDS.safeParse(data)
    const fields = parsed.success ? parsed.data : { copies: {} }
    const caseless = await ignoresCase(project)
    return new CopiesRecord(new Map(Object.entries(fields.copies)), new Map(Object.entries(fields.sources ?? {})), caseless)
  }

  /**
   * The SHA-256 of a copy as it was written.
   * @param path - the copy's path in the project.
   * @returns the SHA-256, or undefined when the record holds none for the path.
   */
  copy(path: string): string | undefined {
    return this.entry(this.copies, path)
  }

  /**
   * The script folder whose copies a folder keeps.
   * @param folder - the folder's path in the project.
   * @returns the SHA-256 of the script folder's real path, or undefined when the record names none.
   */
  source(folder: string): string | undefined {
    return this.entry(this.sources, folder)
  }

  /**
   * Record the copies of a script folder that are in place in its folder.
   * @param folder - the folder's path in the project.
   * @param source - the SHA-256 of the script folder's real path.
   * @param copies - the SHA-256 of each copy by its path in the project.
   * @returns whether the record changed.
   */
  add(folder: string, source: string, copies: ReadonlyMap<string, string>): boolean {
    let changed = this.set(this.sources, folder, source)
    for (const [path, digest] of copies) changed = this.set(this.copies, path, digest) || changed
    return changed
  }

  /**
   * Write the record whole, its paths in order.
   * @param project - the project's folder.
   */
  async write(project: string): Promise<void> {
    const ordered = (map: ReadonlyMap<string, string>): Record<string, string> =>
      Object.fromEntries([...map].sort(([a], [b]) => a < b ? -1 : 1))
    const text = `${JSON.stringify({ copies: ordered(this.copies), sources: ordered(this.sources) }, null, 2)}\n`
    await writeWhole(join(project, ...COPIES_RECORD), Buffer.from(text))
  }

  /** The value that a map of the record holds for a path. */
  private entry(map: ReadonlyMap<string, string>, path: string): string | undefined {
    const key = this.key(map, path)
    return key === undefined ? undefined : map.get(key)
  }

  /** Set the value of a path under the key that names it, or under the path; returns whether the value changed. */
  private set(map: Map<string, string>, path: string, value: string): boolean {
    const key = this.key(map, path) ?? path
    if (map.get(key) === value) return false
    map.set(key, value)
    return true
  }

  /** The key of a map that names a path: the path itself, or where letter case tells no names apart, one that differs only in case. */
  private key(map: ReadonlyMap<string, string>, path: string): string | undefined {
    if (map.has(path)) return path
    if (!this.caseless) return undefined
    const folded = path.toLowerCase()
    return [...map.keys()].find(key => key.toLowerCase() === folded)
  }
}

/**
 * What {@link keepSources} does about one file of a model's sources: copy it over what is in the copy's place, nothing
 * or an earlier copy, whose SHA-256 `found` gives; find the same bytes in place; or keep a file there.
 */
type CopyAction =
  | { readonly action: 'copy'; readonly found: string | undefined }
  | { readonly action: 'in place'; readonly digest: string }
  | { readonly action: 'keep'; readonly why: string }

/** One file of a model's sources: the file, where its copy goes, the copy's path in the project, and what to do about it. */
export type CopyStep = { readonly file: string; readonly target: string; readonly path: string } & CopyAction

/**
 * What to do about one file of a model's sources. Its copy may replace only the file that the record shows an earlier
 * copy wrote at the same path, unchanged since; a file there with the same bytes counts as the copy.
 * @param file - the file.
 * @param target - where its copy goes.
 * @param recorded - the SHA-256 that the record holds for `target`.
 * @returns the action, with why the file in the copy's place stays.
 */
async function copyAction(file: string, target: string, recorded: string | undefined): Promise<CopyAction> {
  let found
  try {
    found = await lstat(target)
  } catch {
    // Nothing readable is in the copy's place: the copy goes there, or its failure becomes the model's note.
    return { action: 'copy', found: undefined }
  }
  if (found.isFile()) {
    const digest = await sha256Of(target)
    if (digest === await sha256Of(file)) return { action: 'in place', digest }
    if (digest === recorded) return { action: 'copy', found: digest }
    if (recorded !== undefined) return { action: 'keep', why: 'it changed after build_models copied it there' }
  }
  return { action: 'keep', why: 'build_models did not copy it there' }
}

/**
 * Whether a copy may still replace what is in its place: nothing, or the file that {@link copyAction} found there,
 * unchanged since.
 * @param target - where the copy goes.
 * @param found - the SHA-256 of the file that was there, or undefined when nothing was.
 * @returns false when a file came there, or the file there changed, since.
 */
async function replaceable(target: string, found: string | undefined): Promise<boolean> {
  let now
  try {
    now = await lstat(target)
  } catch {
    // Nothing readable is in the copy's place, so the copy loses nothing there.
    return true
  }
  return found !== undefined && now.isFile() && await sha256Of(target) === found
}

/**
 * Put the copies of a model's sources into place, all of them or none: copy each file that goes to a temporary file
 * beside its target, check that no target changed since {@link copyAction} looked at it, and then rename the temporary
 * files over the targets, so that a target never holds part of a file.
 * @param steps - the model's files, with what to do about each.
 * @param placed - receives the SHA-256 of each file that is in place, by its path in the project: the files found in
 *   place, and each copy once it went there.
 * @returns the targets that changed, while none of the copies went into place.
 */
export async function placeCopies(steps: readonly CopyStep[], placed: Map<string, string>): Promise<string[]> {
  const copies = steps.flatMap(step => step.action === 'copy' ? [{ ...step, temporary: `${step.target}.${randomUUID()}.part` }] : [])
  try {
    const prepared = []
    for (const copy of copies) {
      await copyFile(copy.file, copy.temporary)
      prepared.push({ ...copy, digest: await sha256Of(copy.temporary) })
    }
    const changed: string[] = []
    for (const copy of prepared) if (!await replaceable(copy.target, copy.found)) changed.push(copy.target)
    if (changed.length > 0) return changed
    for (const step of steps) if (step.action === 'in place') placed.set(step.path, step.digest)
    for (const copy of prepared) {
      await rename(copy.temporary, copy.target)
      placed.set(copy.path, copy.digest)
    }
    return []
  } finally {
    // A temporary file that went into place is no longer there to remove.
    await Promise.all(copies.map(async (copy) => { await rm(copy.temporary, { force: true }) }))
  }
}

/**
 * The folder under {@link SOURCES_FOLDER} that keeps the copies of a script folder: the one of the script folder's name,
 * or, when the record shows that it keeps another script folder's copies, the one of that name, `-`, and the first
 * {@link SOURCE_TAG_DIGITS} hex digits of the script folder's SHA-256. A folder for which the record names no script
 * folder, such as one that a record from before `sources` lists copies in, keeps this script folder's copies.
 * @param record - the project's record of copies.
 * @param name - the script folder's name.
 * @param source - the SHA-256 of the script folder's real path.
 * @returns the folder's name, or undefined when both folders keep other script folders' copies.
 */
function copiesFolder(record: CopiesRecord, name: string, source: string): string | undefined {
  return [name, `${name}-${source.slice(0, SOURCE_TAG_DIGITS)}`].find((candidate) => {
    const owner = record.source([...SOURCES_FOLDER, candidate].join('/'))
    return owner === undefined || owner === source
  })
}

/**
 * The note on a model none of whose sources were copied.
 * @param model - the model.
 * @param kept - a sentence on each file in the way that stayed, or on the folders that keep other copies.
 * @returns the note.
 */
function notCopied(model: PlannedModel, kept: readonly string[]): string {
  return `${kept.join(' ')} None of ${model.name}'s sources were copied: to keep them in the game, build ${model.name} from a script in the `
    + 'game or in a folder of another name.'
}

/**
 * Write a project's record of copies, or keep why it could not be written for the call's notes.
 * @param project - the project's folder.
 * @param record - the project's record of copies.
 * @param unrecorded - why each project's record could not be written; the first failure of a project goes in.
 */
async function writeRecord(project: string, record: CopiesRecord, unrecorded: Map<string, string>): Promise<void> {
  try {
    await record.write(project)
  } catch (error) {
    // The copies stay in place, and the call's notes say that later builds keep them.
    if (!unrecorded.has(project)) unrecorded.set(project, sentence(messageOf(error)))
  }
}

/**
 * Keep the sources of each built model whose script lies outside the game project of its .glb, which agents write where
 * they keep temporary files that can be cleared: copy the script and the modules beside it that it imports, and the
 * .blend file with its measurements unless those lie in the project, into the folder under `assets/blend/` of the
 * project that keeps the copies of the script's folder ({@link copiesFolder}), so that a later change to the model starts
 * from them. A copy replaces only a file that an earlier copy wrote there and that is unchanged since, as the project's
 * {@link COPIES_RECORD} shows, and a file there with the same bytes counts as the copy; while any other file is in the
 * way, or a file in the way changes before the copies go into place, none of the model's files are copied and a note
 * names each file that stayed. An empty `.gdignore` in `assets/blend/`, made when missing, keeps the copies out of
 * Godot's imports. Each model reads the record afresh and writes it as soon as its copies are in place, so a server
 * that stops between two models leaves no copy unrecorded. A copy that fails becomes a note: the models are built
 * either way. Calls must not run this at once ({@link SourceCopies}).
 * @param models - the call's models.
 * @param outcomes - each model's outcome, in the same order.
 * @returns the folders that hold copies, and the notes.
 */
export async function keepSources(models: readonly PlannedModel[], outcomes: readonly ModelOutcome[]): Promise<KeptSources> {
  const folders: string[] = []
  const notes: string[] = []
  /** For each project whose record could not be written, why, from the first failure. */
  const unrecorded = new Map<string, string>()
  for (const [index, outcome] of outcomes.entries()) {
    const model = models[index]
    if (outcome.status !== 'built' || model === undefined) continue
    const project = await projectOf(model.glb)
    if (project === undefined || within(project, resolve(model.script))) continue
    const sources = join(project, ...SOURCES_FOLDER)
    const scripts = dirname(resolve(model.script))
    let folder = join(sources, basename(scripts))
    try {
      const record = await CopiesRecord.read(project)
      const source = createHash('sha256').update(await realpath(scripts)).digest('hex')
      const name = copiesFolder(record, basename(scripts), source)
      if (name === undefined) {
        notes.push(notCopied(model, [`${folder} and ${folder}-${source.slice(0, SOURCE_TAG_DIGITS)} keep the copies of other folders named `
          + `${basename(scripts)}.`]))
        continue
      }
      folder = join(sources, name)
      const outside = within(project, resolve(model.blend)) ? [] : [model.blend, model.report]
      const steps: CopyStep[] = []
      for (const file of [...await scriptFiles(model.script), ...outside]) {
        const path = [...SOURCES_FOLDER, name, basename(file)].join('/')
        const target = join(folder, basename(file))
        steps.push({ file, target, path, ...await copyAction(file, target, record.copy(path)) })
      }
      const kept = steps.flatMap(step => step.action === 'keep' ? [`Kept ${step.target}: ${step.why}.`] : [])
      if (kept.length > 0) {
        notes.push(notCopied(model, kept))
        continue
      }
      await mkdir(folder, { recursive: true })
      // An existing .gdignore, empty or not, stays as the user made it.
      if (!await isFile(join(sources, '.gdignore'))) await writeFile(join(sources, '.gdignore'), '')
      const placed = new Map<string, string>()
      let changed: string[]
      try {
        changed = await placeCopies(steps, placed)
      } finally {
        // The files in place are recorded at once, also when a later copy of the model failed.
        if (placed.size > 0 && record.add([...SOURCES_FOLDER, name].join('/'), source, placed)) await writeRecord(project, record, unrecorded)
      }
      if (changed.length > 0) {
        notes.push(notCopied(model, changed.map(target => `Kept ${target}: it changed while build_models copied ${model.name}'s sources.`)))
        continue
      }
      if (!folders.includes(folder)) folders.push(folder)
    } catch (error) {
      notes.push(`Could not keep a copy of ${model.name}'s sources in ${folder}: ${sentence(messageOf(error))}`)
    }
  }
  for (const [project, reason] of unrecorded) {
    notes.push(`Could not record the copies in ${join(project, ...COPIES_RECORD)}, so later builds keep them as files they did not copy: ${reason}`)
  }
  return { folders, notes }
}

/**
 * The copies that the calls of one Blender server make of their models' sources ({@link keepSources}), one call at a
 * time across every Session and connected agent, since each model's copies read the record of copies and write it
 * again. The server makes one for its lifetime and hands it to the tools of every call.
 */
export class SourceCopies {
  private last: Promise<unknown> = Promise.resolve()

  /**
   * Keep the sources of a call's built models once the calls that asked before have kept theirs.
   * @param models - the call's models.
   * @param outcomes - each model's outcome, in the same order.
   * @returns the folders that hold copies, and the notes.
   */
  async keep(models: readonly PlannedModel[], outcomes: readonly ModelOutcome[]): Promise<KeptSources> {
    const keeping = this.last.then(async () => await keepSources(models, outcomes))
    this.last = Promise.allSettled([keeping])
    return await keeping
  }
}

/** What `py/wasd_build_model.py` reads for one model. */
export interface ModelSpec {
  readonly mode: 'model'
  readonly name: string
  readonly script: string
  readonly args: readonly string[]
  readonly glb: string
  readonly blend: string
  readonly report: string
  readonly replace: boolean
  readonly picture: { readonly edge: number }
}

/** What `py/wasd_build_model.py` reads for a sheet. */
export interface SheetSpec {
  readonly mode: 'sheet'
  /** The models in reading order; a model without `size` is measured from its .glb file. */
  readonly models: readonly { readonly name: string; readonly glb: string; readonly size?: readonly number[] }[]
  readonly png: string
  readonly max_edge: number
  readonly max_pixels: number
  readonly columns: number
}

/**
 * The spec of one model's run.
 * @param model - the model with its paths.
 * @param pictureEdge - the edge in pixels of each view of the model's picture.
 * @returns the spec.
 */
export function modelSpec(model: PlannedModel, pictureEdge: number): ModelSpec {
  return {
    mode: 'model', name: model.name, script: model.script, args: model.args, glb: model.glb, blend: model.blend,
    report: model.report, replace: model.replace, picture: { edge: pictureEdge },
  }
}

const Point = z.tuple([z.number(), z.number(), z.number()])

const ModelReport = z.object({
  name: z.string(),
  seconds: z.number(),
  blender: z.string(),
  size: Point,
  lowest: z.number(),
  triangles: z.int(),
  glb_bytes: z.int(),
  textures: z.array(z.object({
    name: z.string(), size: z.int(), maps: z.array(z.string()), pixels_per_meter: z.number().optional(), strength: z.number().optional(),
  })),
  materials: z.array(z.object({ name: z.string(), kind: z.string() })),
  colors: z.array(z.object({ material: z.string(), kind: z.string(), asked: z.array(z.string()), baked: z.string() })),
  parts: z.array(z.object({ name: z.string(), parent: z.string().nullable(), pivot: Point, triangles: z.int() })),
  empties: z.array(z.object({ name: z.string(), parent: z.string().nullable(), position: Point })),
  collisions: z.array(z.object({ name: z.string(), size: Point, position: Point })),
  tile: z.tuple([z.number(), z.number()]).nullable(),
  animations: z.array(z.string()),
  notes: z.array(z.string()),
})

/** The measurements of one finished model, as `report.json` and the JSON file beside its .blend file hold them. */
export type ModelReport = z.infer<typeof ModelReport>

const ModelError = z.object({
  type: z.string(),
  message: z.string(),
  file: z.string().nullable(),
  line: z.int().nullable(),
  code: z.string().nullable(),
})

/** Why a model's script or its finishing failed, as `error.json` holds it. */
export type ModelError = z.infer<typeof ModelError>

const SheetReport = z.object({ png: z.string(), width: z.int(), height: z.int(), columns: z.int(), models: z.array(z.string()) })

/**
 * A run stopped at its time limit, after `seconds`: the limit of each model with the run's time to load Blender
 * first, or with `limit` `call`, what was left of the call's time when the run started.
 */
export interface RunTimeout {
  readonly status: 'timed-out'
  readonly seconds: number
  readonly limit: 'model' | 'call'
  readonly lastLine?: string | undefined
}

/** How one model's run ended. */
export type ModelOutcome = { readonly name: string } & (
  | { readonly status: 'built'; readonly report: ModelReport }
  | { readonly status: 'failed'; readonly error: ModelError }
  | RunTimeout
  /** The run ended without `report.json` or `error.json`: Blender crashed or was stopped; `end` says how, after "Blender". */
  | { readonly status: 'stopped'; readonly end: string; readonly lastLine?: string | undefined }
  | { readonly status: 'not-started'; readonly reason: string }
  | Unreadable
)

/**
 * The run left a `report.json` or `error.json` without the JSON fields that the driver writes, and `reason` says why:
 * the model's files are in place after a `report.json`, and unchanged after an `error.json`.
 */
export interface Unreadable {
  readonly status: 'unreadable'
  readonly file: 'report.json' | 'error.json'
  readonly reason: string
}

/** How the sheet came out: made at its path, or not made, with why. */
export type SheetOutcome = { readonly made: true; readonly path: string } | { readonly made: false; readonly reason: string }

/** What the result text says besides each model. */
export interface BuildSummary {
  /** Wall time of the call in milliseconds. */
  readonly durationMs: number
  /** Most models that the call's runs built at once. */
  readonly parallel: number
  /** The time that the call may take, in seconds. */
  readonly callSeconds: number
  /** The names of the models whose pictures the result shows, in order. */
  readonly pictures: readonly string[]
  /** The sheet, when the call asked for one. */
  readonly sheet?: SheetOutcome | undefined
  /** The `sheet_with` files that do not exist, which the sheet leaves out. */
  readonly absent?: readonly string[] | undefined
  /** The copies of the sources of models built from scripts outside their game project. */
  readonly kept?: KeptSources | undefined
}

/**
 * A coordinate as the result prints it: up to 3 decimals, without trailing zeros or a negative zero.
 * @param value - meters.
 * @returns the text.
 */
function coordinate(value: number): string {
  const text = value.toFixed(3).replace(/\.?0+$/u, '')
  return text === '-0' ? '0' : text
}

function position(values: readonly number[]): string {
  return values.map(coordinate).join(' ')
}

function count(value: number): string {
  return value.toLocaleString('en-US')
}

function owned(name: string, parent: string | null): string {
  return parent === null ? name : `${name}<${parent}`
}

/**
 * The lines of one built model.
 * @param report - its measurements.
 * @returns the lines, the first unindented.
 */
function builtLines(report: ModelReport): string[] {
  const [width, height, depth] = report.size
  const lines = [`${report.name}  ${width.toFixed(2)} x ${height.toFixed(2)} x ${depth.toFixed(2)} m (w x h x d)  `
    + `${count(report.triangles)} triangles  .glb ${formatBytes(report.glb_bytes)}`]
  if (report.textures.length > 0) {
    lines.push(`  textures: ${report.textures.map(texture => `${texture.name} ${String(texture.size)} (${texture.maps.join(', ')}`
      + (texture.strength === undefined ? ')' : ` x${coordinate(texture.strength)})`)
      + (texture.pixels_per_meter === undefined ? '' : ` at ${String(Math.round(texture.pixels_per_meter))} px/m`)).join('; ')}`)
  }
  const kinds = new Map<string, string[]>()
  for (const material of report.materials) kinds.set(material.kind, [...kinds.get(material.kind) ?? [], material.name])
  if (report.materials.length > 1 || kinds.has('flat')) {
    lines.push(`  materials: ${[...kinds].map(([kind, names]) => `${names.join(', ')} (${kind})`).join('; ')}`)
  }
  if (report.colors.length > 0) {
    lines.push(`  baked colors: ${report.colors.map(color => `${color.kind} ${color.baked}`
      + (color.asked.length === 0 ? '' : ` (asked ${color.asked.join(', ')})`)
      + (color.material === report.name ? '' : ` in ${color.material}`)).join(' | ')}`)
  }
  const simplified = report.notes.some(note => note.startsWith('Simplified'))
  if (report.parts.length > 0) {
    lines.push(`  parts: ${report.parts.map(part => `${owned(part.name, part.parent)} ${position(part.pivot)}`
      + (simplified ? ` (${count(part.triangles)} tris)` : '')).join(' | ')}`)
  }
  if (report.empties.length > 0) {
    lines.push(`  empties: ${report.empties.map(empty => `${owned(empty.name, empty.parent)} ${position(empty.position)}`).join(' | ')}`)
  }
  if (report.collisions.length > 0) {
    lines.push(`  collisions: ${report.collisions.map(box => `${box.name} ${box.size.map(coordinate).join(' x ')} at ${position(box.position)}`)
      .join(' | ')}`)
  }
  if (report.tile !== null) {
    const along = report.tile.flatMap((period, index) => period === 0 ? [] : [`${coordinate(period)} m along ${index === 0 ? 'x' : 'z'}`])
    if (along.length > 0) lines.push(`  tile: repeats every ${along.join(' and ')}`)
  }
  if (report.animations.length > 0) lines.push(`  animations: ${report.animations.join(', ')}`)
  if (report.notes.length > 0) lines.push(`  notes: ${report.notes.join(' ')}`)
  return lines
}

/**
 * The lines of one model.
 * @param outcome - how its run ended.
 * @param callSeconds - the time that the call may take.
 * @returns the lines, the first unindented.
 */
function modelLines(outcome: ModelOutcome, callSeconds: number): string[] {
  const last = (line: string | undefined): string => line === undefined ? '' : `; last line: ${line}`
  switch (outcome.status) {
    case 'built':
      return builtLines(outcome.report)
    case 'failed': {
      const { error } = outcome
      const where = error.file === null ? '' : ` at ${basename(error.file)}${error.line === null ? '' : ` line ${String(error.line)}`}`
      return [
        `${outcome.name}  FAILED${where}: ${error.type}: ${error.message}`,
        ...error.code === null ? [] : [`    ${error.code}`],
        '  No file was written for this model.',
      ]
    }
    case 'timed-out':
      return [outcome.limit === 'model'
        ? `${outcome.name}  TIMED OUT after ${String(outcome.seconds)} s${last(outcome.lastLine)}`
        : `${outcome.name}  STOPPED after ${String(outcome.seconds)} s, when the call's ${String(callSeconds)} seconds ran out${last(outcome.lastLine)}`]
    case 'stopped':
      return [`${outcome.name}  FAILED: Blender ${outcome.end} before the model was finished${last(outcome.lastLine)}`]
    case 'not-started':
      return [`${outcome.name}  NOT BUILT: ${outcome.reason}`]
    case 'unreadable':
      return [
        `${outcome.name}  FAILED: the build's ${outcome.file} could not be read: ${outcome.reason}`,
        outcome.file === 'report.json'
          ? '  Its .glb and .blend were written; its measurements are in the .json beside the .blend.'
          : '  No file was written for this model.',
      ]
    default:
      return assertNever(outcome, 'ModelOutcome')
  }
}

/**
 * The result text of a `build_models` call.
 * @param outcomes - each model's outcome in the order of `models`.
 * @param summary - the call's duration, its runs at once, its time limit, the pictures shown, and the sheet.
 * @returns the text: a summary line, each model, where the files are, and what the pictures show.
 */
export function buildModelsText(outcomes: readonly ModelOutcome[], summary: BuildSummary): string {
  const built = outcomes.flatMap(outcome => outcome.status === 'built' ? [outcome.report] : [])
  const version = built[0] === undefined ? '' : ` (Blender ${built[0].blender})`
  const lines = [
    `Built ${String(built.length)} of ${String(outcomes.length)} ${outcomes.length === 1 ? 'model' : 'models'} in `
    + `${String(Math.round(summary.durationMs / 1000))} s, ${String(summary.parallel)} at a time${version}. Sizes and positions are in meters in `
    + 'Godot\'s axes (x right, y up, the model\'s front toward +z); a part\'s position is its pivot in the model.',
    '',
    ...outcomes.flatMap(outcome => modelLines(outcome, summary.callSeconds)),
    '',
  ]
  const closing: string[] = []
  if (built.length > 0) {
    closing.push('Each .glb is at its glb path; its .blend is at its blend path, by default beside the script, with a .json of these '
      + 'measurements beside it.')
  }
  const { kept } = summary
  if (kept !== undefined && kept.folders.length > 0) {
    closing.push(`The game keeps copies of the scripts outside it, with their modules and .blend files, in ${kept.folders.join(', ')}: `
      + 'start later changes to those models there.')
  }
  if (kept !== undefined) closing.push(...kept.notes)
  if (outcomes.some(outcome => outcome.status === 'timed-out' && outcome.limit === 'call')) {
    closing.push('Build the stopped models again in a call with fewer models.')
  }
  if (summary.pictures.length > 0) closing.push(`Pictures follow in this order: ${summary.pictures.join(', ')}. ${PICTURE_VIEWS}`)
  const { sheet } = summary
  if (sheet?.made === true) {
    closing.push(`${summary.pictures.length > 0 ? 'The last picture' : 'The picture'} is the sheet, saved to ${sheet.path}: pass that file to `
      + 'graphics_review once the whole batch looks right.')
  } else if (sheet !== undefined) {
    closing.push(`The sheet was not made: ${sheet.reason}`)
  }
  const absent = summary.absent ?? []
  if (absent.length > 0) {
    closing.push(`${absent.length === 1 ? 'This sheet_with file does' : 'These sheet_with files do'} not exist, so the sheet leaves `
      + `${absent.length === 1 ? 'it' : 'them'} out: ${absent.join(', ')}.`)
  }
  lines.push(closing.join(' '))
  return lines.join('\n').trimEnd()
}

/** How a run that left neither a report nor an error ended, as a clause after `Blender`. */
function exitClause(run: ScriptRunReport): string {
  if (run.exitCode !== undefined) return `exited with code ${String(run.exitCode)}`
  return `was stopped by ${run.signal ?? 'a signal'}`
}

/** A JSON file of a run: absent, its value, or why it is not JSON. */
type RunJson =
  | { readonly status: 'absent' }
  | { readonly status: 'parsed'; readonly value: unknown }
  | { readonly status: 'invalid'; readonly reason: string }

/**
 * Read a JSON file that a run wrote into its `files` folder.
 * @param files - the run's `files` folder.
 * @param name - the file's name.
 * @returns the parsed value, absent when the run did not write the file, or why its text is not JSON.
 */
async function readRunJson(files: string, name: string): Promise<RunJson> {
  let text: string
  try {
    text = await readFile(join(files, name), 'utf8')
  } catch {
    // A run writes one of report.json and error.json; the other is absent.
    return { status: 'absent' }
  }
  try {
    return { status: 'parsed', value: JSON.parse(text) }
  } catch (error) {
    // A file that is not JSON fails only the model or the sheet of its run.
    return { status: 'invalid', reason: messageOf(error) }
  }
}

/**
 * Why a run's JSON file does not have the fields of the driver's, as one line: the first problem and where it is.
 * @param error - the failed parse.
 * @returns the reason.
 */
function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return 'its fields are not the driver\'s'
  return issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`
}

/** How a driver run ended: with its report, its error, at a time limit, without either file, not at all, or unread. */
type RunEnd =
  | { readonly status: 'done'; readonly report: unknown }
  | { readonly status: 'failed'; readonly error: ModelError }
  | RunTimeout
  | { readonly status: 'stopped'; readonly end: string; readonly lastLine?: string | undefined }
  | { readonly status: 'not-started'; readonly reason: string }
  | Unreadable

/**
 * How a driver run ended, from its report and the files it left. The driver's files appear only together: a model's
 * `report.json` and picture with its other files, and a sheet's `report.json` and JPEG copy before its PNG moves into
 * place; `error.json` only on failure. So either JSON file decides the end whatever the process did afterwards.
 * @param run - the run's report.
 * @param timeoutMs - the time limit of each run of its call.
 * @returns the end, with the parsed `report.json` or `error.json`.
 */
async function runEnd(run: ScriptRunReport, timeoutMs: number): Promise<RunEnd> {
  if (run.status === 'not-started') return { status: 'not-started', reason: run.reason ?? 'no reason was given' }
  const files = join(run.folder, 'files')
  const error = await readRunJson(files, 'error.json')
  if (error.status === 'invalid') return { status: 'unreadable', file: 'error.json', reason: error.reason }
  if (error.status === 'parsed') {
    const parsed = ModelError.safeParse(error.value)
    if (!parsed.success) return { status: 'unreadable', file: 'error.json', reason: firstIssue(parsed.error) }
    return { status: 'failed', error: parsed.data }
  }
  const report = await readRunJson(files, 'report.json')
  if (report.status === 'invalid') return { status: 'unreadable', file: 'report.json', reason: report.reason }
  if (report.status === 'parsed') return { status: 'done', report: report.value }
  if (run.status === 'timed-out') {
    const limit = run.limitMs < timeoutMs + (run.loadMs ?? 0) ? 'call' : 'model'
    return { status: 'timed-out', seconds: Math.round(run.limitMs / 1000), limit, lastLine: run.lastLine }
  }
  return { status: 'stopped', end: exitClause(run), lastLine: run.lastLine }
}

/**
 * How one model's run ended.
 * @param name - the model's name.
 * @param run - the run's report.
 * @param timeoutMs - the time limit of each model.
 * @returns the outcome, with the model's measurements when it was built.
 */
async function modelOutcome(name: string, run: ScriptRunReport, timeoutMs: number): Promise<ModelOutcome> {
  const end = await runEnd(run, timeoutMs)
  if (end.status !== 'done') return { name, ...end }
  const parsed = ModelReport.safeParse(end.report)
  if (!parsed.success) return { name, status: 'unreadable', file: 'report.json', reason: firstIssue(parsed.error) }
  return { name, status: 'built', report: parsed.data }
}

/**
 * A built model's picture for its hand-over when the result shows no pictures.
 * @param path - the picture in the run's `files` folder.
 * @returns its bytes, or undefined when it cannot be read, which leaves the model out of the hand-overs.
 */
async function pictureOf(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  } catch {
    // A model whose picture cannot be read is not uploaded, and its call still reports it built.
    return undefined
  }
}

/**
 * Build `build_models`.
 * @param dependencies - the data directory and the time limits.
 * @param scripts - the server's script runs, which build the models.
 * @param options - the time limit of a model whose call names none, the picture's edge, the sheet's pixels, and whether
 *   built models are handed over for their upload.
 * @param copies - the server's copies of models' sources, which keep the calls of every tool set one at a time.
 * @param handOvers - the server's hand-overs of built models, which the call starts and does not wait for.
 * @returns the tool.
 */
export function buildModelsTool(
  dependencies: AppToolDependencies, scripts: Pick<BlenderScripts, 'runAndRead'>, options: BuildModelsOptions,
  copies: Pick<SourceCopies, 'keep'>, handOvers: Pick<ModelHandOvers, 'start'>,
): AppTool<z.ZodRawShape> {
  const maxTimeoutSeconds = Math.max(1, Math.floor(dependencies.maxTimeoutMs / 1000))
  const defaultTimeoutSeconds = Math.round(options.modelTimeoutMs / 1000)
  return defineAppTool({
    name: 'build_models',
    afterLostState: 'run',
    title: 'Build models',
    description: 'Build 3D models from Python scripts and finish them, many at once. Each script runs in a new Blender process and only '
      + 'makes the model with the wasd_model library: shapes, materials, parts, and empties (the Blender guide lists the functions). The '
      + 'tool then finishes every model the same way: it bakes all materials into one texture atlas, keeps glowing materials with their '
      + 'strength, exports the .glb, saves the .blend, measures the model, and renders one picture of it: two views from above, one from '
      + 'eye height in torchlight, and a close-up. The result lists for each model its size, triangles, parts and empties with their '
      + 'positions, textures, and notes on what looks wrong, followed by the pictures. A script that fails reports its error and line, '
      + 'and the other models are still built. To change a model, edit its script and call this tool again with only that model. Set '
      + 'sheet to also get one picture of all the models, each in its own cell with its name and size, which is the picture to pass to '
      + 'graphics_review. This tool does not use or change the Blender session\'s scene.',
    input: buildModelsInput(maxTimeoutSeconds, defaultTimeoutSeconds),
    async run(args, signal) {
      const started = Date.now()
      const models = planModels(args)
      const listed = args.sheet_with ?? []
      if (args.sheet === undefined && listed.length > 0) throw new Error('sheet_with adds models to the sheet: set sheet too.')
      const earlier = earlierFiles(models, listed)
      const absent = await checkFiles(models, earlier)
      const sheetWith = earlier.filter(glb => !absent.includes(glb))
      const timeoutMs = (args.timeout_seconds ?? defaultTimeoutSeconds) * 1000
      const driver = await materializePayload(BUILD_MODEL_SCRIPT, dependencies.dataRoot)
      const folder = join(dependencies.dataRoot, MODELS_FOLDER, randomUUID())
      await mkdir(folder, { recursive: true })
      try {
        const specs = await Promise.all(models.map(async (model, index) => {
          const path = join(folder, `${String(index + 1)}.json`)
          await writeFile(path, JSON.stringify(modelSpec(model, options.modelPictureEdge)))
          return path
        }))
        // A sheet that a failed call leaves must not pass for one of this batch.
        if (args.sheet !== undefined) await rm(args.sheet, { force: true })
        // The runs' reports and pictures are read while newer calls cannot prune their folder.
        const { batch, outcomes, images, pictures } = await scripts.runAndRead({
          script: driver,
          runs: models.map((model, index) => ({ args: [specs[index] as string], name: model.name })),
          timeoutMs,
          callTimeoutMs: dependencies.maxTimeoutMs,
          startedAt: started,
        }, signal, async (report) => {
          const ends = await Promise.all(models.map(async (model, index) =>
            await modelOutcome(model.name, report.runs[index] as ScriptRunReport, timeoutMs)))
          const shown: AppToolImage[] = []
          const names: string[] = []
          for (const [index, outcome] of ends.entries()) {
            if (outcome.status !== 'built') continue
            const path = join((report.runs[index] as ScriptRunReport).folder, 'files', 'picture.jpg')
            const picture = args.pictures === false ? undefined : await readFile(path)
            if (picture !== undefined) {
              shown.push({ data: picture, mimeType: 'image/jpeg' })
              names.push(outcome.name)
            }
            if (!options.modelUploads) continue
            // The picture is read while the run's folder is kept; the hand-over's copies do not hold up the result.
            const handedPicture = picture ?? await pictureOf(path)
            const { name, script, blend } = models[index] as PlannedModel
            if (handedPicture !== undefined) handOvers.start({ name, script, blend, picture: handedPicture, report: outcome.report })
          }
          return { batch: report, outcomes: ends, images: shown, pictures: names }
        })
        const kept = await copies.keep(models, outcomes)
        let sheet: SheetOutcome | undefined
        if (args.sheet !== undefined) {
          const made = await makeSheet(args.sheet, models, outcomes, sheetWith, {
            scripts, driver, folder, started, callMs: dependencies.maxTimeoutMs, maxPixels: options.sheetMaxPixels, signal,
          })
          sheet = made.outcome
          if (made.image !== undefined) images.push(made.image)
        }
        const callSeconds = Math.round(dependencies.maxTimeoutMs / 1000)
        const summary = { durationMs: Date.now() - started, parallel: batch.parallel, callSeconds, pictures, sheet, absent, kept }
        const text = buildModelsText(outcomes, summary)
        const result = { text: [...batch.notes, text].join('\n\n'), images }
        if (outcomes.some(outcome => outcome.status === 'built')) return result
        // A call that built nothing because every model's script raised failed by the agent's own scripts.
        const raised = outcomes.every(outcome => outcome.status === 'failed' && outcome.error.file !== null)
        return { ...result, isError: true, ...raised ? { failure: SCRIPT_ERROR } : {} }
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
  })
}

/** What the sheet's run needs from the call. */
interface SheetRun {
  readonly scripts: Pick<BlenderScripts, 'runAndRead'>
  readonly driver: string
  /** The call's folder of spec files. */
  readonly folder: string
  /** When the call began, as `Date.now()` gave it. */
  readonly started: number
  /** The time that the call may take, in milliseconds. */
  readonly callMs: number
  /** Most pixels of the sheet. */
  readonly maxPixels: number
  readonly signal: AbortSignal
}

/** What follows each reason why the sheet was not made, except that no model was built. */
const SHEET_AGAIN = ' To make it, call build_models again with one of these models, sheet, and the other .glb files in sheet_with.'

/** How the sheet came out, and its JPEG copy for the result when it was made. */
interface SheetMade {
  readonly outcome: SheetOutcome
  readonly image?: AppToolImage
}

/** The sheet was not made, for a reason that a call of build_models with the sheet can overcome. */
function notMade(reason: string): SheetMade {
  return { outcome: { made: false, reason: `${reason}${SHEET_AGAIN}` } }
}

/**
 * How the sheet came out, from its run's report and files.
 * @param path - the sheet's .png file.
 * @param report - the sheet's script call's report.
 * @param callMs - the time that the call may take, in milliseconds.
 * @returns the outcome, and the sheet's JPEG copy when it was made.
 */
async function sheetResult(path: string, report: ScriptCallReport, callMs: number): Promise<SheetMade> {
  const sheetRun = report.runs[0] as ScriptRunReport
  const end = await runEnd(sheetRun, callMs)
  switch (end.status) {
    case 'done': {
      const parsed = SheetReport.safeParse(end.report)
      if (!parsed.success) return notMade(`its run's report.json could not be read: ${sentence(firstIssue(parsed.error))}`)
      return { outcome: { made: true, path }, image: { data: await readFile(join(sheetRun.folder, 'files', 'sheet.jpg')), mimeType: 'image/jpeg' } }
    }
    case 'failed':
      return notMade(sentence(`${end.error.type}: ${end.error.message}`))
    case 'timed-out':
      return notMade(`its run was stopped after ${String(end.seconds)} s, when the call's ${String(Math.round(callMs / 1000))} seconds ran out.`)
    case 'stopped':
      return notMade(`Blender ${end.end}.`)
    case 'not-started':
      return notMade(sentence(end.reason))
    case 'unreadable':
      return notMade(`its run's ${end.file} could not be read: ${sentence(end.reason)}`)
    default:
      return assertNever(end, 'RunEnd')
  }
}

/**
 * Render the sheet of the models that were built and of the `sheet_with` files, in one more run that may take what is
 * left of the call's time. A sheet in a game project's `.wasdengine/sheets` folder first gets the folder made with the
 * files that keep its pictures, and the work file of a run that was stopped, out of the game and out of git.
 * @param path - the sheet's .png file.
 * @param models - the call's models.
 * @param outcomes - each model's outcome, in the same order.
 * @param sheetWith - the .glb files of earlier calls, from {@link earlierFiles}, shown after the call's models.
 * @param run - the driver, the spec folder, the call's time, and the sheet's pixels.
 * @returns how the sheet came out, and its JPEG copy for the result when it was made.
 */
async function makeSheet(
  path: string, models: readonly PlannedModel[], outcomes: readonly ModelOutcome[], sheetWith: readonly string[], run: SheetRun,
): Promise<SheetMade> {
  const entries: { name: string; glb: string; size?: readonly number[] }[] = outcomes.flatMap((outcome, index) => outcome.status === 'built'
    ? [{ name: outcome.name, glb: (models[index] as PlannedModel).glb, size: outcome.report.size }] : [])
  if (entries.length === 0) return { outcome: { made: false, reason: 'no model was built.' } }
  if (Date.now() >= run.started + run.callMs) return notMade(`the models used all of the call's ${String(Math.round(run.callMs / 1000))} seconds.`)
  for (const glb of sheetWith) entries.push({ name: basename(stem(glb)), glb })
  const spec: SheetSpec = {
    mode: 'sheet', models: entries, png: path, max_edge: AGENT_IMAGE_MAX_EDGE, max_pixels: run.maxPixels, columns: SHEET_COLUMNS,
  }
  const specPath = join(run.folder, 'sheet.json')
  await writeFile(specPath, JSON.stringify(spec))
  const sheets = dirname(path)
  if (basename(sheets) === 'sheets' && basename(dirname(sheets)) === '.wasdengine') {
    await mkdir(sheets, { recursive: true })
    await markSheetsFolder(sheets)
  }
  return await run.scripts.runAndRead({
    script: run.driver,
    runs: [{ args: [specPath], name: 'sheet' }],
    // The sheet's run may take the rest of the call's time, which ends it.
    timeoutMs: run.callMs,
    callTimeoutMs: run.callMs,
    startedAt: run.started,
  }, run.signal, async report => await sheetResult(path, report, run.callMs))
}

/** The message of an error, or the text of a thrown value that is not an Error. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A text that ends in a period, as one sentence among others. */
function sentence(text: string): string {
  return /[.!?]$/u.test(text) ? text : `${text}.`
}

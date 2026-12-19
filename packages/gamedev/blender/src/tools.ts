/**
 * Blender MCP tools. Each tool validates the agent's arguments, sends one request to the worker
 * method of the same name, validates the worker's reply, and returns compact text plus images;
 * `run_script` instead runs a script in Blender processes of its own through the server's script runs, and
 * `build_models` (`models.ts`) and `edit_video` (`video.ts`) run their drivers there.
 */
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  AGENT_IMAGE_MAX_BYTES, AGENT_IMAGE_MAX_EDGE, SCRIPT_ERROR, WorkerReplyError, defineAppTool, executePythonTool, formatBytes, replyParser,
  withSetupNotes,
} from '@deepseek-ai/dsh-app-mcp'
import type { AppTool, AppToolDependencies, JsonObject, WorkerErrorCode } from '@deepseek-ai/dsh-app-mcp'
import {
  LISTED_RUN_FILES, MAX_RUN_NAME_CHARS, MAX_SCRIPT_ARGS, MAX_SCRIPT_RUNS, type BlenderScripts, type ScriptCallReport, type ScriptRunReport,
} from './scripts.ts'
import type { ModelHandOvers } from './model-uploads.ts'
import { buildModelsTool, type BuildModelsOptions, type SourceCopies } from './models.ts'
import { absoluteFile, absolutePath } from './paths.ts'
import type { BlenderServerOptions } from './types.ts'
import { editVideoTool } from './video.ts'

/** Longest edge of a final render requested through tool arguments. */
export const RENDER_MAX_EDGE = 2048

/** Most object names one tool call accepts. */
export const OBJECT_LIST_LIMIT = 300

const NAME_MAX = 255
const IDENTIFIER_MAX = 300
const LISTED_NAMES = 50

const parseReply = replyParser('Blender')

function objectNames(description: string): z.ZodArray<z.ZodString> {
  return z.array(z.string().min(1).max(NAME_MAX)).min(1).max(OBJECT_LIST_LIMIT).describe(description)
}

function listNames(names: readonly string[], total: number): string {
  const shown = names.slice(0, LISTED_NAMES)
  const more = total - shown.length
  return shown.join(', ') + (more > 0 ? ` and ${String(more)} more` : '')
}

/** The sentence that names the `execute_python` names a scene replacement removed, or nothing when there were none. */
function clearedNames(names: readonly string[], total: number): string {
  return total === 0 ? '' : ` The names that execute_python had defined are gone: ${listNames(names, total)}.`
}

function formatVector(values: readonly (number | null)[]): string {
  return `(${values.map(value => value === null ? 'n/a' : String(value)).join(', ')})`
}

const Vector3 = z.array(z.number().nullable()).length(3)

const WorkerImage = z.object({
  path: z.string(),
  mime_type: z.enum(['image/png', 'image/jpeg']),
  width: z.int(),
  height: z.int(),
})

const ClearedNames = { cleared: z.array(z.string()), cleared_count: z.int() }

const NewSceneReply = z.object({ empty: z.boolean(), objects: z.array(z.string()), ...ClearedNames })

const OpenReply = z.object({
  file: z.string(), scene: z.string(), scenes: z.array(z.string()), objects: z.array(z.string()), object_count: z.int(), ...ClearedNames,
})

const SaveReply = z.object({ path: z.string(), bytes: z.int() })

const ImportReply = z.object({ objects: z.array(z.string()), count: z.int(), omitted: z.int() })

const ExportGltfReply = z.object({
  path: z.string(), format: z.enum(['GLB', 'GLTF_SEPARATE']), bytes: z.int(), objects: z.int(), files: z.array(z.string()),
  applied_modifiers: z.boolean(), shape_keys_dropped: z.array(z.string()),
})

/**
 * Seconds of a render budget that Cycles may spend sampling. The rest covers scene synchronization, denoising, and
 * saving the images, which the time limit does not count.
 * @param budgetMs - the render request's budget.
 * @returns whole seconds, at least 1.
 */
export function renderSamplingSeconds(budgetMs: number): number {
  const budget = budgetMs / 1000
  return Math.max(1, Math.floor(budget - Math.min(60, budget / 4)))
}

const ExportFileReply = z.object({ path: z.string(), format: z.string(), bytes: z.int() })

/** Directions a preview looks from, in the order a preview's parameter lists them. */
const PREVIEW_VIEWS = ['iso', 'front', 'back', 'left', 'right', 'top'] as const

/** Edge in pixels of each view that `render_preview` renders when the call names no size. */
const PREVIEW_EDGE = 768

const PreviewReply = z.object({
  width: z.int(),
  height: z.int(),
  views: z.array(z.string()).min(1),
  shading: z.string(),
  objects: z.int(),
  framing: z.object({ min: Vector3, max: Vector3, size: Vector3 }),
  image: WorkerImage,
  note: z.string().optional(),
})

const RenderReply = z.object({
  path: z.string(),
  width: z.int(),
  height: z.int(),
  engine: z.string(),
  camera: z.string(),
  seconds: z.number().nullable(),
  image: WorkerImage,
})

const ApiReply = z.object({ text: z.string() })

const CheckpointReply = z.object({ checkpoint: z.int() })

/** Paths the worker may write for the agent-visible copy of an image. */
function agentImagePaths(stem: string): readonly string[] {
  return [`${stem}.png`, `${stem}.jpg`]
}

/** The preview arguments that `execute_python` passes on in `preview`: the directions, the objects, and the shading. */
function previewChoices() {
  return {
    views: z.array(z.enum(PREVIEW_VIEWS)).min(1).max(PREVIEW_VIEWS.length)
      .refine(views => new Set(views).size === views.length, 'must not repeat a view').optional()
      .describe('Several directions in one image instead of view, such as ["front", "right", "top", "iso"], tiled left to right and top to bottom.'),
    objects: objectNames('Objects to frame and show with their children; omit for the whole scene.').optional(),
    shading: z.enum(['solid', 'material']).optional().describe('solid (default) or material.'),
  }
}

/** The arguments of `render_preview`. */
function previewInput() {
  return {
    width: z.int().min(64).max(AGENT_IMAGE_MAX_EDGE).optional().describe(`Image width in pixels, of each view in views (default ${String(PREVIEW_EDGE)}).`),
    height: z.int().min(64).max(AGENT_IMAGE_MAX_EDGE).optional().describe(`Image height in pixels, of each view in views (default ${String(PREVIEW_EDGE)}).`),
    view: z.enum(PREVIEW_VIEWS).optional()
      .describe('Viewing direction (default iso, from front-right-above). front looks along +Y; top looks down -Z.'),
    ...previewChoices(),
  }
}

type PreviewArgs = z.infer<z.ZodObject<ReturnType<typeof previewInput>>>

/** The text of a preview: what it shows, from which directions, and the bounds it framed. */
function previewText(reply: z.infer<typeof PreviewReply>): string {
  const { min, max, size } = reply.framing
  const [first] = reply.views
  const shown = reply.views.length === 1
    ? `Rendered a ${String(reply.width)}x${String(reply.height)} ${reply.shading} preview (${String(first)} view) of ${String(reply.objects)} objects.`
    : `Rendered a ${reply.shading} preview of ${String(reply.objects)} objects in ${String(reply.views.length)} views of `
      + `${String(reply.width)}x${String(reply.height)}, left to right and top to bottom: ${reply.views.join(', ')}.`
  return `${shown} World bounds ${formatVector(min)} to ${formatVector(max)}, size ${formatVector(size)}.`
    + (reply.note === undefined ? '' : ` ${reply.note}`)
}

async function readAgentImage(image: z.infer<typeof WorkerImage>, allowed: readonly string[]): Promise<{ data: Uint8Array; mimeType: 'image/png' | 'image/jpeg' }> {
  if (!allowed.includes(image.path)) throw new WorkerReplyError(`The Blender worker returned an image outside the requested files: ${image.path}`)
  return { data: await readFile(image.path), mimeType: image.mime_type }
}

async function removeFiles(paths: readonly string[]): Promise<void> {
  await Promise.all(paths.map(async (path) => { await rm(path, { force: true }) }))
}

function renderStamp(): string {
  return `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`
}

/** Most files of each run that the result of a call with several runs names. */
const NAMED_RUN_FILES = 5

/** Longest list of a run's arguments that the result of a call with several runs quotes. */
const QUOTED_ARGS_CHARS = 120

/** Longest argument a run accepts, in characters. */
const ARG_MAX = 4096

/** How each run status reads in a tally, in tally order. */
const STATUS_WORDS = { 'finished': 'finished', 'failed': 'failed', 'timed-out': 'timed out', 'not-started': 'not started' } as const

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

/** The text with a period at its end, unless it ends in one already. */
function sentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`
}

/** A run's files as a clause: `no files`, or the count and up to `limit` names. */
function describeFiles(run: ScriptRunReport, limit: number): string {
  if (run.totalFiles === 0) return 'no files'
  const shown = run.files.slice(0, limit)
  const more = run.totalFiles - shown.length
  return `${String(run.totalFiles)} ${run.totalFiles === 1 ? 'file' : 'files'}: ${shown.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`
}

/** How a run ended, as a clause such as `finished in 2.0 s` or `failed with exit code 1 in 0.4 s`. */
function describeRunEnd(run: ScriptRunReport): string {
  switch (run.status) {
    case 'finished':
      return `finished in ${seconds(run.durationMs)}`
    case 'failed':
      return run.exitCode === undefined
        ? `was ended by ${run.signal ?? 'a signal'} after ${seconds(run.durationMs)}`
        : `failed with exit code ${String(run.exitCode)} in ${seconds(run.durationMs)}`
    case 'timed-out':
      return `was stopped at its time limit after ${seconds(run.durationMs)}`
    case 'not-started':
      return `did not start: ${run.reason ?? 'no reason was given'}`
  }
}

/**
 * The failure code of a `run_script` call of which no run finished: `SCRIPT_ERROR` when every run exited with a code
 * other than 0, which the script's uncaught exception, its `sys.exit`, or a `blend` file that Blender cannot open gives,
 * and `WORKER_TIMEOUT` when every run was stopped at its time limit. A run that a signal ended or that did not start,
 * and runs that ended in different ways, give none.
 * @param runs - the call's runs, none of them finished.
 * @returns the code, or undefined.
 */
function scriptCallFailure(runs: readonly ScriptRunReport[]): typeof SCRIPT_ERROR | WorkerErrorCode | undefined {
  if (runs.every(run => run.status === 'failed' && run.exitCode !== undefined)) return SCRIPT_ERROR
  if (runs.every(run => run.status === 'timed-out')) return 'WORKER_TIMEOUT'
  return undefined
}

/**
 * The result text of a `run_script` call.
 * @param report - the call's report.
 * @returns setup notes first, then the call, each run, and for a call with one run the end of its output.
 */
export function formatScriptCall(report: ScriptCallReport): string {
  const blend = report.blend === undefined ? '' : ` on ${report.blend}`
  const parts = [...report.notes]
  if (report.runs.length === 1) {
    const run = report.runs[0] as ScriptRunReport
    const cut = run.outputCut === true ? ' (cut at scriptLogBytes)' : ''
    const lines = [sentence(`Ran ${report.script}${blend} with ${report.runtime}: it ${describeRunEnd(run)}`)]
    if (run.status !== 'not-started') lines.push(`Results: ${run.folder} (output.log${cut}; ${describeFiles(run, LISTED_RUN_FILES)} in files/).`)
    if (report.output !== undefined) {
      const omitted = report.omittedLines ?? 0
      lines.push(report.output === '' ? 'The script printed nothing.'
        : `${omitted > 0 ? `output (${String(omitted)} earlier lines are in output.log)` : 'output'}:\n${report.output}`)
    }
    parts.push(lines.join('\n'))
    return parts.join('\n\n')
  }
  const tally = Object.entries(STATUS_WORDS).flatMap(([status, words]) => {
    const count = report.runs.filter(run => run.status === status).length
    return count === 0 ? [] : [`${String(count)} ${words}`]
  }).join(', ')
  const lines = [
    `Ran ${report.script}${blend} ${String(report.runs.length)} times, up to ${String(report.parallel)} at a time, with ${report.runtime}, `
    + `in ${seconds(report.durationMs)}: ${tally}. Results: ${report.resultsDir} (summary.json, and output.log and files/ in each run's folder).`,
  ]
  for (const run of report.runs) {
    const label = run.folder.slice(report.resultsDir.length + 1)
    const args = JSON.stringify(run.args)
    const quoted = args.length > QUOTED_ARGS_CHARS ? `${args.slice(0, QUOTED_ARGS_CHARS)}…` : args
    const files = run.status === 'not-started' ? '' : `; ${describeFiles(run, NAMED_RUN_FILES)}`
    const last = run.lastLine === undefined ? '' : ` Last line: ${run.lastLine}`
    lines.push(`${sentence(`${label} ${quoted}: ${describeRunEnd(run)}${files}`)}${last}`)
  }
  parts.push(lines.join('\n'))
  return parts.join('\n\n')
}

/**
 * Build the Blender tool set.
 * @param dependencies - worker access, setup notes, data directory, and timeout budgets.
 * @param scripts - the server's script runs, which `run_script`, `build_models`, and `edit_video` start.
 * @param options - the size of the preview that `execute_python` renders after its code, and the options of `build_models`.
 * @param copies - the server's copies of models' sources, which keep the `build_models` calls of every tool set one at a time.
 * @param handOvers - the server's hand-overs of the models that `build_models` builds, for their upload.
 * @returns the tools in the order the server lists them.
 */
export function blenderTools(
  dependencies: AppToolDependencies, scripts: Pick<BlenderScripts, 'run' | 'runAndRead'>,
  options: Pick<BlenderServerOptions, 'executePreviewEdge' | 'executePreviewMaxEdge'> & BuildModelsOptions, copies: Pick<SourceCopies, 'keep'>,
  handOvers: Pick<ModelHandOvers, 'start'>,
): readonly AppTool<z.ZodRawShape>[] {
  const { call, dataRoot, requestTimeoutMs } = dependencies
  const previews = join(dataRoot, 'previews')
  // The same bounds as execute_python's timeout_seconds.
  const defaultTimeoutSeconds = Math.round(requestTimeoutMs / 1000)
  const maxTimeoutSeconds = Math.max(1, Math.floor(dependencies.maxTimeoutMs / 1000))

  /**
   * Render a preview into a private file and read the image the agent sees, then delete both files.
   * @param args - the preview's arguments.
   * @param signal - cancels the render.
   * @param maxEdge - the longest edge of the image the agent sees, to which the worker scales a larger preview down.
   * @returns the preview's text and image.
   * @throws Error when the call names view and views, and as the worker request fails.
   */
  async function renderPreview(
    args: PreviewArgs, signal: AbortSignal, maxEdge: number = AGENT_IMAGE_MAX_EDGE,
  ): Promise<{ text: string; image: { data: Uint8Array; mimeType: 'image/png' | 'image/jpeg' } }> {
    if (args.view !== undefined && args.views !== undefined) throw new Error('Pass view or views, not both.')
    const id = randomUUID()
    const path = join(previews, `${id}.png`)
    const stem = join(previews, `${id}-agent`)
    const params: JsonObject = {
      path,
      width: args.width ?? PREVIEW_EDGE,
      height: args.height ?? PREVIEW_EDGE,
      ...args.views === undefined ? { view: args.view ?? 'iso' } : { views: args.views },
      shading: args.shading ?? 'solid',
      agent_image: { stem, max_edge: maxEdge, max_bytes: AGENT_IMAGE_MAX_BYTES },
    }
    if (args.objects !== undefined) params.objects = args.objects
    try {
      const reply = parseReply(PreviewReply, 'render_preview', await call('render_preview', params, { signal }))
      return { text: previewText(reply), image: await readAgentImage(reply.image, [path, ...agentImagePaths(stem)]) }
    } finally {
      await removeFiles([path, ...agentImagePaths(stem)])
    }
  }

  const executePython = executePythonTool(dependencies, {
    app: 'Blender',
    title: 'Run Blender Python',
    description: 'Run Python in the Blender session. bpy, bmesh, mathutils, math, and json are imported, and names you define '
      + 'persist between calls until new_scene or open_blend replaces the scene. Assign `result` to return a value as JSON (vectors '
      + 'become lists, datablocks become {type, name}, integers beyond ±(2^53 − 1) strings of digits, other objects their repr). Printed '
      + 'output is returned, up to 20000 characters. An exception makes the call fail and returns its traceback. When the timeout '
      + 'expires, Blender restarts and unsaved changes are lost. Pass preview to see the result in the same call: after code that '
      + 'raises no exception, it renders the scene as render_preview does with those arguments, such as {"views": ["front", "iso"]}.',
  })
  return [
    buildModelsTool(dependencies, scripts, options, copies, handOvers),
    defineAppTool({
      name: 'scene_info',
      afterLostState: 'run',
      title: 'Scene summary',
      description: 'Summarize the open Blender scene as JSON: file path and unsaved changes, frame range, render settings, units, '
        + 'the collection tree, and up to 300 objects with location, rotation (radians), scale, dimensions, data, materials, '
        + 'modifiers, visibility, and evaluated triangle counts for meshes.',
      input: {},
      async run(_args, signal) {
        return withSetupNotes(dependencies, { text: JSON.stringify(await call('scene_info', {}, { signal })) })
      },
    }),
    defineAppTool({
      name: 'object_info',
      afterLostState: 'fail',
      title: 'Object details',
      description: 'Describe one object as JSON: local and world transforms, world bounding box, mesh statistics (vertices, faces, '
        + 'triangles before and after modifiers, UV maps, vertex groups, shape keys), modifiers with their settings, materials with '
        + 'node types, Principled BSDF inputs, and image textures, constraints, custom properties, and animation.',
      input: { name: z.string().min(1).max(NAME_MAX).describe('Exact object name.') },
      async run(args, signal) {
        return withSetupNotes(dependencies, { text: JSON.stringify(await call('object_info', { name: args.name }, { signal })) })
      },
    }),
    defineAppTool({
      ...executePython,
      input: {
        ...executePython.input,
        preview: z.union([z.boolean(), z.object(previewChoices())]).optional()
          .describe(`A small preview after the code, as render_preview renders it, at ${String(options.executePreviewEdge)} pixels a view in an `
            + `image at most ${String(options.executePreviewMaxEdge)} pixels a side; true or {} renders the iso solid preview. For a closer `
            + 'look, call render_preview.'),
      },
      async run(args, signal) {
        const { preview, ...code } = args
        const result = await executePython.run(code, signal)
        if (preview === undefined || preview === false || result.isError === true) return result
        const choices = preview === true ? {} : preview
        const before = result.text.trimEnd()
        try {
          const edge = options.executePreviewEdge
          const shown = await renderPreview({ ...choices, width: edge, height: edge }, signal, options.executePreviewMaxEdge)
          return { ...result, text: `${before}\n\n${shown.text}`, images: [...result.images ?? [], shown.image] }
        } catch (error) {
          signal.throwIfAborted()
          // The code ran and changed the scene, so its result stands; the agent can preview again.
          return { ...result, text: `${before}\n\nThe code ran, but the preview failed: ${error instanceof Error ? error.message : String(error)}` }
        }
      },
    }),
    defineAppTool({
      name: 'new_scene',
      afterLostState: 'run',
      title: 'New scene',
      description: 'Replace the open scene with a new one, discarding unsaved changes, checkpoints, and the names that execute_python defined.',
      input: {
        empty: z.boolean().optional().describe('true (default) starts with no objects; false starts with Blender\'s default cube, camera, and light.'),
      },
      async run(args, signal) {
        const reply = parseReply(NewSceneReply, 'new_scene', await call('new_scene', { empty: args.empty ?? true }, { signal }))
        const text = reply.objects.length === 0
          ? 'Started a new empty scene.'
          : `Started a new scene with ${listNames(reply.objects, reply.objects.length)}.`
        return withSetupNotes(dependencies, { text: text + clearedNames(reply.cleared, reply.cleared_count) })
      },
    }),
    defineAppTool({
      name: 'open_blend',
      afterLostState: 'run',
      title: 'Open .blend file',
      description: 'Open a .blend file, replacing the open scene and discarding unsaved changes, checkpoints, and the names that execute_python '
        + 'defined. Scripts stored in the file do not run.',
      input: { path: absolutePath('Absolute path of the .blend file.') },
      async run(args, signal) {
        const reply = parseReply(OpenReply, 'open_blend', await call('open_blend', { path: args.path }, { signal }))
        const scenes = reply.scenes.length > 1 ? ` (scenes: ${reply.scenes.join(', ')})` : ''
        return withSetupNotes(dependencies, {
          text: `Opened ${reply.file}. Scene "${reply.scene}"${scenes} has ${String(reply.object_count)} objects: ${listNames(reply.objects, reply.object_count)}.`
            + clearedNames(reply.cleared, reply.cleared_count),
        })
      },
    }),
    defineAppTool({
      name: 'save_blend',
      afterLostState: 'fail',
      title: 'Save .blend file',
      description: 'Save the scene as a .blend file. With path, save under that name (creating missing folders) and keep using it; '
        + 'without path, save the current file.',
      input: { path: absolutePath('Absolute path ending in .blend; omit to save the current file.').optional() },
      async run(args, signal) {
        const reply = parseReply(SaveReply, 'save_blend', await call('save_blend', args.path === undefined ? {} : { path: args.path }, { signal }))
        return withSetupNotes(dependencies, { text: `Saved ${reply.path} (${formatBytes(reply.bytes)}).` })
      },
    }),
    defineAppTool({
      name: 'import_file',
      afterLostState: 'fail',
      title: 'Import file',
      description: 'Import a file into the open scene by its extension: .glb or .gltf, .fbx, .obj, .stl, .ply, .usd, .usda, .usdc, '
        + '.usdz, .abc, .svg, or .blend (appends every object). Returns the names of the new objects.',
      input: { path: absolutePath('Absolute path of the file to import.') },
      async run(args, signal) {
        const reply = parseReply(ImportReply, 'import_file', await call('import_file', { path: args.path }, { signal }))
        const text = reply.count === 0
          ? `Imported ${args.path}, which added no objects.`
          : `Imported ${String(reply.count)} objects: ${listNames(reply.objects, reply.count)}.`
        return withSetupNotes(dependencies, { text })
      },
    }),
    defineAppTool({
      name: 'export_gltf',
      afterLostState: 'fail',
      title: 'Export glTF',
      description: 'Export glTF 2.0 for a game engine: .glb (one file) or .gltf (with .bin and texture files). Exports the current '
        + 'scene, or only the selection objects and their children, hidden ones included. Output is +Y up and never Draco-compressed; '
        + 'missing folders are created, and a file already at path is deleted first, so a failed export leaves none.',
      input: {
        path: absolutePath('Absolute output path ending in .glb or .gltf.'),
        selection: objectNames('Objects to export with their children; omit to export the whole scene.').optional(),
        apply_modifiers: z.boolean().optional().describe('Apply modifiers to exported meshes. Default: true when an exported '
          + 'object has a modifier other than Armature. Applying drops the shape keys of every mesh that has a modifier, '
          + 'Armature included.'),
        animations: z.boolean().optional().describe('Export animations (default true).'),
        format: z.enum(['GLB', 'GLTF_SEPARATE']).optional().describe('GLB for .glb paths (default), GLTF_SEPARATE for .gltf paths.'),
      },
      async run(args, signal) {
        const params: JsonObject = {
          path: args.path,
          animations: args.animations ?? true,
          format: args.format ?? (args.path.toLowerCase().endsWith('.glb') ? 'GLB' : 'GLTF_SEPARATE'),
        }
        if (args.apply_modifiers !== undefined) params.apply_modifiers = args.apply_modifiers
        if (args.selection !== undefined) params.selection = args.selection
        const reply = parseReply(ExportGltfReply, 'export_gltf', await call('export_gltf', params, { signal }))
        const files = reply.files.length > 1 ? ` Files: ${reply.files.join(', ')}.` : ''
        const dropped = reply.shape_keys_dropped.length === 0 ? '' : ' Applying modifiers dropped the shape keys of '
          + `${listNames(reply.shape_keys_dropped, reply.shape_keys_dropped.length)}; export with apply_modifiers false to keep them.`
        return withSetupNotes(dependencies, {
          text: `Exported ${String(reply.objects)} objects to ${reply.path} (${reply.format}, ${formatBytes(reply.bytes)}).${files}${dropped}`,
        })
      },
    }),
    defineAppTool({
      name: 'export_file',
      afterLostState: 'fail',
      title: 'Export file',
      description: 'Export the scene, or only the selection objects and their children, hidden ones included, as FBX (.fbx), OBJ '
        + '(.obj), STL (.stl), or USD (.usd, .usda, .usdc, .usdz). Missing folders are created, and a file already at path is deleted '
        + 'first, so a failed export leaves none. Use export_gltf for game-engine assets.',
      input: {
        path: absolutePath('Absolute output path with the extension of the format.'),
        format: z.enum(['fbx', 'obj', 'stl', 'usd']).describe('Output format.'),
        selection: objectNames('Objects to export with their children; omit to export the whole scene.').optional(),
      },
      async run(args, signal) {
        const params: JsonObject = { path: args.path, format: args.format }
        if (args.selection !== undefined) params.selection = args.selection
        const reply = parseReply(ExportFileReply, 'export_file', await call('export_file', params, { signal }))
        return withSetupNotes(dependencies, { text: `Exported ${reply.format.toUpperCase()} to ${reply.path} (${formatBytes(reply.bytes)}).` })
      },
    }),
    defineAppTool({
      name: 'render_preview',
      afterLostState: 'run',
      title: 'Preview render',
      description: 'Look at the scene: render an image from an orthographic camera framed on every renderable object, or on the '
        + 'listed objects and their children with other geometry hidden. solid (default) is fast flat shading with outlines in '
        + 'material base colors; material renders node materials and textures with EEVEE, lit by the scene lights (or a temporary '
        + 'sun when there are none). views shows several directions in one image. The scene, its camera, and its render settings are '
        + 'left unchanged.',
      input: previewInput(),
      async run(args, signal) {
        const shown = await renderPreview(args, signal)
        return withSetupNotes(dependencies, { text: shown.text, images: [shown.image] })
      },
    }),
    defineAppTool({
      name: 'render',
      afterLostState: 'fail',
      title: 'Render',
      description: 'Render the scene from its camera, or from the named camera object, to a PNG file and show the image. Width, '
        + 'height, engine, and samples apply to this render only; omitted ones use the scene settings. Fails when the scene has '
        + 'no camera; use render_preview to look at a scene without one.',
      input: {
        path: absolutePath('Absolute output path ending in .png; default: a new file under the Blender data folder.').optional(),
        width: z.int().min(16).max(RENDER_MAX_EDGE).optional().describe('Output width in pixels.'),
        height: z.int().min(16).max(RENDER_MAX_EDGE).optional().describe('Output height in pixels.'),
        engine: z.enum(['EEVEE', 'CYCLES', 'WORKBENCH']).optional().describe('Render engine.'),
        samples: z.int().min(1).max(4096).optional().describe('Samples for EEVEE or CYCLES.'),
        camera: z.string().min(1).max(NAME_MAX).optional().describe('Camera object to render from instead of the scene camera.'),
        timeout_seconds: z.int().min(1).max(maxTimeoutSeconds).optional().describe('Seconds before Blender is stopped and '
          + `restarted, losing unsaved changes (default ${String(defaultTimeoutSeconds)}). CYCLES stops sampling early to finish in time.`),
      },
      async run(args, signal) {
        const stem = join(previews, `${randomUUID()}-agent`)
        const path = args.path ?? join(dataRoot, 'renders', `${renderStamp()}.png`)
        const budgetMs = args.timeout_seconds === undefined ? requestTimeoutMs : args.timeout_seconds * 1000
        const params: JsonObject = {
          path,
          time_limit: renderSamplingSeconds(budgetMs),
          agent_image: { stem, max_edge: AGENT_IMAGE_MAX_EDGE, max_bytes: AGENT_IMAGE_MAX_BYTES },
        }
        for (const key of ['width', 'height', 'engine', 'samples', 'camera'] as const) {
          const value = args[key]
          if (value !== undefined) params[key] = value
        }
        try {
          const reply = parseReply(RenderReply, 'render', await call('render', params, { signal, timeoutMs: budgetMs }))
          const image = await readAgentImage(reply.image, [path, ...agentImagePaths(stem)])
          const seconds = reply.seconds === null ? '' : ` in ${String(reply.seconds)} s`
          const scaled = reply.image.path === path ? '' : ` The image shown is a ${String(reply.image.width)}x${String(reply.image.height)} copy.`
          return withSetupNotes(dependencies, {
            text: `Rendered ${String(reply.width)}x${String(reply.height)} with ${reply.engine} from camera "${reply.camera}"${seconds} and saved ${reply.path}.${scaled}`,
            images: [image],
          })
        } finally {
          await removeFiles(agentImagePaths(stem))
        }
      },
    }),
    defineAppTool({
      name: 'python_api',
      afterLostState: 'run',
      title: 'Blender Python API',
      description: 'Read Blender Python API documentation from the running Blender: a type (bpy.types.Object), a property or '
        + 'function (bpy.types.Object.location), also through other properties (bpy.types.Scene.render.engine), an operator '
        + '(bpy.ops.mesh.primitive_cube_add) or operator module (bpy.ops.mesh), bpy.data and bpy.context members, or mathutils, '
        + 'bmesh, and bpy_extras names. Shows types, defaults, ranges, enum items, parameters, and descriptions for this Blender version.',
      input: { identifier: z.string().min(1).max(IDENTIFIER_MAX).describe('Dotted API name, for example bpy.types.Mesh.from_pydata.') },
      async run(args, signal) {
        const reply = parseReply(ApiReply, 'python_api', await call('python_api', { identifier: args.identifier }, { signal }))
        return withSetupNotes(dependencies, { text: reply.text })
      },
    }),
    defineAppTool({
      name: 'run_script',
      afterLostState: 'run',
      title: 'Run a Blender script',
      description: 'Run a Python file in new headless Blender processes, as blender --background --factory-startup --python <file> -- <args> '
        + 'does, for batch work such as processing many assets or animations: each run is a Blender process of its own that starts '
        + 'from the default scene, or from blend, and ends with the script, apart from the scene of the other tools. The script reads '
        + 'its arguments from sys.argv after "--", imports wasd_addons as execute_python does, and writes result files to the '
        + 'folder that the WASD_OUTPUT_DIR environment variable names. Pass runs to run it several times at once with other '
        + 'arguments, as many at a time as this computer allows. The result gives each run\'s exit code, last output line, files, '
        + 'and folder, which keeps its output.log; for a single run, also the end of its output.',
      input: {
        script: absoluteFile('Absolute path of the .py file.', '.py'),
        args: z.array(z.string().max(ARG_MAX)).max(MAX_SCRIPT_ARGS).optional().describe('Arguments of a single run.'),
        runs: z.array(z.object({
          args: z.array(z.string().max(ARG_MAX)).max(MAX_SCRIPT_ARGS).optional().describe('Arguments of this run.'),
          name: z.string().min(1).max(MAX_RUN_NAME_CHARS).optional().describe('Name of this run, which its folder carries.'),
        })).min(1).max(MAX_SCRIPT_RUNS).optional().describe('Runs at once, instead of args: one item per run.'),
        blend: absoluteFile('Absolute path of a .blend file that each run opens before the script; default: Blender\'s default scene.', '.blend')
          .optional(),
        timeout_seconds: z.int().min(1).max(maxTimeoutSeconds).optional().describe('Seconds each run may take before it is stopped '
          + `(default ${String(defaultTimeoutSeconds)}); all runs of a call end within ${String(maxTimeoutSeconds)} seconds.`),
      },
      async run(args, signal) {
        if (args.args !== undefined && args.runs !== undefined) throw new Error('Pass args for a single run or runs for several, not both.')
        const report = await scripts.run({
          script: args.script,
          ...args.blend === undefined ? {} : { blend: args.blend },
          runs: args.runs === undefined
            ? [{ args: args.args ?? [] }]
            : args.runs.map(run => ({ args: run.args ?? [], ...run.name === undefined ? {} : { name: run.name } })),
          timeoutMs: args.timeout_seconds === undefined ? requestTimeoutMs : args.timeout_seconds * 1000,
          callTimeoutMs: dependencies.maxTimeoutMs,
        }, signal)
        if (report.runs.some(run => run.status === 'finished')) return { text: formatScriptCall(report), isError: false }
        const failure = scriptCallFailure(report.runs)
        return { text: formatScriptCall(report), isError: true, ...failure === undefined ? {} : { failure } }
      },
    }),
    editVideoTool(dependencies, scripts),
    defineAppTool({
      name: 'checkpoint',
      afterLostState: 'fail',
      title: 'Checkpoint',
      description: 'Remember the current scene state so undo can return to it. new_scene and open_blend clear checkpoints.',
      input: {},
      async run(_args, signal) {
        const reply = parseReply(CheckpointReply, 'checkpoint', await call('checkpoint', {}, { signal }))
        return withSetupNotes(dependencies, { text: `Saved checkpoint ${String(reply.checkpoint)}; undo returns the scene to this state.` })
      },
    }),
    defineAppTool({
      name: 'undo',
      afterLostState: 'fail',
      title: 'Undo',
      description: 'Return the scene to the latest checkpoint, discarding changes made since. Calling undo again right away goes '
        + 'back one more checkpoint, down to the scene as it was opened or created; Blender keeps only its 32 most recent undo steps, '
        + 'so older checkpoints expire.',
      input: {},
      async run(_args, signal) {
        const reply = parseReply(CheckpointReply, 'undo', await call('undo', {}, { signal }))
        const state = reply.checkpoint === 0 ? 'the state it was opened or created in' : `checkpoint ${String(reply.checkpoint)}`
        return withSetupNotes(dependencies, { text: `Restored the scene to ${state}. Look objects up by name again; Python references from before the undo may be invalid.` })
      },
    }),
    defineAppTool({
      name: 'close_session',
      afterLostState: 'run',
      title: 'Close session',
      description: 'Quit this Blender session once you have finished with it, so another agent can start one: this computer runs only a few '
        + 'at once. Save what you need first: the open scene, unsaved changes, checkpoints, and execute_python names are lost, also for '
        + 'every agent that shares this session. A later call starts a fresh Blender with its default scene.',
      input: {},
      async run(_args, signal) {
        const stopped = await dependencies.stopWorker(signal)
        const later = 'A later call starts a fresh Blender with its default scene.'
        return { text: stopped ? `Blender quit, so another agent can start one. ${later}` : `Blender was not running, so nothing closed. ${later}` }
      },
    }),
  ]
}

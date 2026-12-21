/**
 * The model-facing Sculta tools. `sculta_eval` evaluates Sculta-Pipe source into meshes and can write files in the same
 * call, `sculta_render` shows a preview image, `sculta_export` writes mesh files from a script or converts an existing
 * file, `sculta_inspect` measures and lints, and `sculta_spec` prints the language reference. Each call runs one Sculta
 * process, so nothing but files persists between calls.
 * @module @deepseek-ai/dsh-sculta/src/tools
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, ToolArgsError, type InferValue, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { ATTACHED_IMAGE_SCHEMA, checkedInteger, pathWithin, shownPreview, type PreviewSurface } from '@deepseek-ai/dsh-game-mcp/kit'
import {
  checkExit, convertArguments, evalArguments, inspectArguments, lintArguments, MAX_PREVIEW_SIZE, MESH_EXTENSIONS, parseObservation, PIVOTS,
  planOutputs, PROFILES, renderArguments, runProcess, specArguments, UNITS, VIEWS, type ConvertOptions, type EvalOptions, type OutputPlan,
  type PreviewOptions, type ProcessResult,
} from './cli.ts'
import { ScultaError } from './errors.ts'
import type { ScultaRuntime } from './runtime.ts'

/** Longest script, in characters, that one call accepts. */
export const MAX_SCRIPT_CHARS = 200_000

/** What the tools need from the plugin. */
export interface ScultaToolHost {
  /** The executable's install. */
  readonly runtime: ScultaRuntime
  /** Time limit of one Sculta process in milliseconds. */
  readonly commandTimeoutMs: number
  /** Time limit that the first call's download adds to the process limit, in milliseconds. */
  readonly downloadTimeoutMs: number
  /** Most bytes of text one process may print. */
  readonly maxOutputBytes: number
  /** Absolute folder for preview images that a call does not keep. */
  readonly scratchRoot: string
  /**
   * The calling Session's working directory, the only folder whose files the tools read and write.
   * @param exec - the call's execution.
   * @returns the absolute folder.
   */
  workingDirectory(exec: ToolRunContext): Promise<string>
}

/** How the definitions show preview images. */
export type ScultaToolSurface = PreviewSurface<ImageAttachmentRef>

const STRING = { type: 'string', required: true } as const
const INTEGER = { type: 'integer', required: true } as const
const BOOLEAN = { type: 'boolean', required: true } as const

const FILES = {
  type: 'array',
  required: true,
  items: { type: 'object', additionalProperties: false, properties: { path: STRING, bytes: INTEGER } },
} as const

const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    report: { type: 'string', required: true, description: 'Sculta\'s own report: the first line, one line per part, and the diff.' },
    parts: { type: 'integer' },
    elapsedMs: { type: 'number' },
    files: FILES,
    preview: ATTACHED_IMAGE_SCHEMA,
    previewError: { type: 'string' },
  },
} as const

const INSPECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { report: STRING, linted: BOOLEAN },
} as const

const SPEC_SCHEMA = { type: 'object', additionalProperties: false, properties: { spec: STRING } } as const

type ResultValue = InferValue<typeof RESULT_SCHEMA>

const VIEW_PARAMETER = {
  type: 'string', enum: [...VIEWS],
  description: 'Camera for the PNG: iso, front, back, right, left, top, or quad (front, right, top, and iso in one image, the default).',
} as const

const SIZE_PARAMETER = { type: 'integer', description: `Edge of the PNG in pixels, 1 to ${MAX_PREVIEW_SIZE}. Default: Sculta's 512.` } as const

const UNIT_PARAMETER = { type: 'string', enum: [...UNITS], description: 'Unit of the numbers in the script: m (default), cm, mm, um, in, or ft. Exported files carry it.' } as const

const SCRIPT_PARAMETER = {
  type: 'string', required: true,
  description: 'Sculta-Pipe source, for example `plate = box(4, 2, 0.4) | bevel("top_rim", 0.05) | cut(cyl(0.5, 1))`. Run sculta_spec for the language.',
} as const

const SCENE_PARAMETER = {
  type: 'boolean',
  description: 'true to export and render every named part together, with their materials. Default: false, which writes only the last modified part; use true for assemblies.',
} as const

const STRICT_PARAMETER = {
  type: 'boolean',
  description: 'Reject results that are not watertight manifold solids and write nothing. Default: true; pass false only to look at a broken result.',
} as const

const CRITIQUE_PARAMETER = { type: 'boolean', description: 'Append craftsmanship lint: thin walls, floating shells, interpenetrating parts. Default: false.' } as const

const PIVOT_PARAMETER = {
  type: 'string', enum: [...PIVOTS],
  description: 'Origin of each part\'s node in .glb and .gltf: origin (default), center, or base, the bottom centre that game engines expect for props.',
} as const

const SMOOTH_PARAMETER = { type: 'number', description: 'Auto-smooth angle in degrees for parts that never call smooth() or flat(); 0 is flat. Default: 35.' } as const

const OUTPUT_FORMATS = `${MESH_EXTENSIONS.map(extension => `.${extension}`).join(', ')}, .png (studio preview), and .svg (dimensioned blueprint)`

function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

function fail(message: string): never {
  throw new ToolArgsError([message])
}

function kilobytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

function renderResult(verb: string, value: ResultValue): string {
  const written = value.files.length === 0
    ? []
    : [`Wrote ${value.files.length} ${value.files.length === 1 ? 'file' : 'files'}: ${value.files.map(file => `${file.path} (${kilobytes(file.bytes)})`).join(', ')}.`]
  return [
    `${verb}${value.elapsedMs === undefined ? '' : ` in ${value.elapsedMs} ms`}.`,
    ...written,
    ...value.previewError === undefined ? [] : [`The preview image could not be shown: ${value.previewError}`],
    value.report,
  ].join('\n')
}

function imageBlocks(value: ResultValue): ContentBlock[] {
  // The value holds the reference that the attachment store returned, so its id is a stored attachment id.
  return value.preview === undefined ? [] : [{ type: 'image', attachment: { ...value.preview, attachmentId: brandString<AttachmentId>(value.preview.attachmentId) } }]
}

/** The size of each written file, or the failure when Sculta reported success without writing it. */
async function writtenFiles(paths: readonly string[]): Promise<Array<{ path: string; bytes: number }>> {
  const files: Array<{ path: string; bytes: number }> = []
  for (const path of paths) {
    let bytes: number
    try {
      bytes = (await stat(path)).size
    } catch (error) {
      throw new ScultaError(`Sculta reported success but ${path} was not written.`, 'SCULTA_DISK_FAILED', { cause: error })
    }
    files.push({ path, bytes })
  }
  return files
}

function checkedScript(script: string): string {
  if (script.trim() === '') fail('script is empty.')
  if (script.length > MAX_SCRIPT_CHARS) fail(`script is ${script.length} characters; the most is ${MAX_SCRIPT_CHARS}. Split the model into parts or use loops and def macros.`)
  return script
}

interface EvalArgs {
  readonly unit?: EvalOptions['unit']
  readonly strict?: boolean
  readonly scene?: boolean
  readonly critique?: boolean
  readonly pivot?: EvalOptions['pivot']
  readonly smooth?: number
  readonly view?: PreviewOptions['view']
  readonly size?: number
}

function evalOptions(root: string, args: EvalArgs): { options: EvalOptions; preview: PreviewOptions } {
  const size = args.size === undefined ? undefined : checkedInteger(args.size, 512, 'size', 1, MAX_PREVIEW_SIZE, fail)
  if (args.smooth !== undefined && !(args.smooth >= 0 && args.smooth <= 180)) fail('smooth is an angle from 0 to 180 degrees.')
  return {
    options: {
      strict: args.strict ?? true,
      scene: args.scene ?? false,
      critique: args.critique ?? false,
      ...args.unit === undefined ? {} : { unit: args.unit },
      ...args.pivot === undefined ? {} : { pivot: args.pivot },
      ...args.smooth === undefined ? {} : { smooth: args.smooth },
      // A script may read the files of the project and nothing outside it.
      fsRoot: root,
    },
    preview: { ...args.view === undefined ? {} : { view: args.view }, ...size === undefined ? {} : { size } },
  }
}

/**
 * Resolve a path the call names against the working directory.
 * @param root - the working directory.
 * @param requested - a relative path, or an absolute one inside the working directory.
 * @returns the absolute path.
 * @throws ToolArgsError for a path outside the working directory, as `../x` or an absolute path elsewhere. A symbolic link
 * inside it that points outside is not followed up.
 */
function inside(root: string, requested: string): string {
  const absolute = resolve(root, requested)
  if (pathWithin(root, absolute) === undefined) fail(`${requested} is outside the working directory ${root}; the Sculta tools read and write only inside it.`)
  return absolute
}

/** Validate output paths without touching the disk: inside the working directory, with supported extensions. */
function outputPlan(root: string, paths: readonly string[]): { plan: OutputPlan; absolute: string[] } {
  const absolute = paths.map(path => inside(root, path))
  return { plan: planOutputs(absolute), absolute }
}

async function exists(path: string): Promise<boolean> {
  return await stat(path).then(() => true, () => false)
}

/**
 * Make the folders of the outputs, run the work, and when it fails remove the outputs that did not exist before, so a
 * timeout or a rejected script leaves no half-written file.
 */
async function cleaningUp<T>(paths: readonly string[], work: () => Promise<T>): Promise<T> {
  const existed = await Promise.all(paths.map(exists))
  for (const path of paths) await mkdir(dirname(path), { recursive: true })
  try {
    return await work()
  } catch (error) {
    await Promise.all(paths.filter((_, index) => existed[index] !== true).map(path => rm(path, { force: true })))
    throw error
  }
}

async function run(
  host: ScultaToolHost, args: readonly string[], cwd: string, exec: ToolRunContext, stdin?: string,
): Promise<ProcessResult> {
  const executable = await host.runtime.executable(exec.signal)
  const result = await runProcess(executable, args, {
    cwd, signal: exec.signal, timeoutMs: host.commandTimeoutMs, maxOutputBytes: host.maxOutputBytes,
    ...stdin === undefined ? {} : { stdin },
  })
  checkExit(result)
  return result
}

async function pngPreview(
  surface: ScultaToolSurface, exec: ToolRunContext, file: string, name: string,
): ReturnType<typeof shownPreview<ImageAttachmentRef>> {
  return await shownPreview(surface, exec, async () => ({ data: await readFile(file), mediaType: 'image/png' as const }), name)
}

/** Fields of a result value from a finished evaluation. */
async function resultOf(
  surface: ScultaToolSurface, exec: ToolRunContext, result: ProcessResult, written: readonly string[], png: string | undefined,
): Promise<ResultValue> {
  const observation = parseObservation(result.stdout)
  const shown = png === undefined ? {} : await pngPreview(surface, exec, png, 'sculta-preview')
  return {
    report: observation.text,
    ...observation.parts === undefined ? {} : { parts: observation.parts },
    ...observation.elapsedMs === undefined ? {} : { elapsedMs: observation.elapsedMs },
    files: await writtenFiles(written),
    ...shown,
  }
}

/**
 * Build the Sculta tool definitions.
 * @param host - plugin operations the tools call.
 * @param surface - how the definitions show the PNG previews.
 * @returns the definitions, not registered.
 */
export function scultaToolDefinitions(host: ScultaToolHost, surface: ScultaToolSurface): ToolDefinition[] {
  const timeoutMs = host.commandTimeoutMs + host.downloadTimeoutMs
  return [defineTool({
    name: 'sculta_eval',
    description: 'Prefer this for 3D modeling: it builds meshes from Sculta-Pipe source (box, cyl, sphere, torus, loft, sweep, text3d, booleans cut/add, bevel, shell, subsurf, patterns) in milliseconds with no GUI, and checks that every part is a watertight solid. Pass outputs to write files in the same call: '
      + `${OUTPUT_FORMATS}. A .png output is shown to you as an image. Each call starts from an empty scene, so give the whole script every time. Sculta is a small headless engine: use Blender (blender_* tools) only for Cycles rendering or baking, FBX or .blend files, rigging and animation, or video. For the language, call sculta_spec.`,
    parameters: {
      script: SCRIPT_PARAMETER,
      outputs: { type: 'array', items: { type: 'string' }, description: `Files to write, relative to the working directory; the extension picks the format. Any of ${OUTPUT_FORMATS}. Existing files are overwritten. Default: write nothing.` },
      unit: UNIT_PARAMETER, scene: SCENE_PARAMETER, strict: STRICT_PARAMETER, critique: CRITIQUE_PARAMETER, pivot: PIVOT_PARAMETER,
      smooth: SMOOTH_PARAMETER, view: VIEW_PARAMETER, size: SIZE_PARAMETER,
    },
    output: { schema: RESULT_SCHEMA, render: (_args, value) => [...textBlocks(renderResult('Sculta evaluated the script', value)), ...imageBlocks(value)] },
    timeoutMs,
    async execute(args, exec) {
      const script = checkedScript(args.script)
      const root = await host.workingDirectory(exec)
      const { options, preview } = evalOptions(root, args)
      const { plan, absolute } = outputPlan(root, args.outputs ?? [])
      return await cleaningUp(absolute, async () => {
        const result = await run(host, evalArguments(options, plan, preview), root, exec, script)
        return await resultOf(surface, exec, result, absolute, plan.render)
      })
    },
  }), defineTool({
    name: 'sculta_render',
    description: 'Look at a Sculta-Pipe script: renders a zero-GPU studio preview and shows it to you as an image, in milliseconds. Use it after every change to a model you are building; the default quad view shows front, right, top, and iso together, and a single view such as front shows a thin edge. Pass path to keep the PNG. For Cycles-quality renders use Blender instead.',
    parameters: { script: SCRIPT_PARAMETER, view: VIEW_PARAMETER, size: SIZE_PARAMETER, scene: SCENE_PARAMETER, strict: STRICT_PARAMETER, unit: UNIT_PARAMETER, path: { type: 'string', description: 'Keep the PNG here, relative to the working directory. Default: show it without saving a file.' } },
    output: { schema: RESULT_SCHEMA, render: (_args, value) => [...textBlocks(renderResult('Sculta rendered the preview', value)), ...imageBlocks(value)] },
    timeoutMs,
    // Two renders that keep a PNG at one path would write the same file.
    isConcurrencySafe: args => args.path === undefined,
    async execute(args, exec) {
      const script = checkedScript(args.script)
      const root = await host.workingDirectory(exec)
      const { options, preview } = evalOptions(root, { ...args, critique: false })
      const kept = args.path === undefined ? undefined : outputPlan(root, [args.path]).plan.render
      if (args.path !== undefined && kept === undefined) fail('path must end in .png.')
      const png = kept ?? join(host.scratchRoot, `preview-${randomUUID()}.png`)
      if (kept === undefined) await mkdir(host.scratchRoot, { recursive: true })
      try {
        return await cleaningUp(kept === undefined ? [] : [kept], async () => {
          const result = await run(host, renderArguments(options, png, preview), root, exec, script)
          return await resultOf(surface, exec, result, kept === undefined ? [] : [kept], png)
        })
      } finally {
        if (kept === undefined) await rm(png, { force: true })
      }
    },
  }), defineTool({
    name: 'sculta_export',
    description: `Write 3D files with Sculta, the fast way to export: from a script (evaluates it, then writes), or from an existing file in input (converts it: .glb, .gltf, .obj, .stl, .3mf, .ply, .usda, .usdz, .dae, .amf, .x3d, .wrl, .off, .vox, .step, .dxf, .svg, and .fbx or .blend files that Sculta can read). Formats: ${OUTPUT_FORMATS}. Several outputs in one call share one evaluation. Units and Y-up or Z-up axes are converted. Use .glb or .gltf for Godot, .stl or .3mf for printing, .step for CAD, .usdz for Apple AR. Sculta cannot write .fbx or .blend: for those, export .glb and use Blender.`,
    parameters: {
      script: { type: 'string', description: 'Sculta-Pipe source to evaluate. Give exactly one of script and input.' },
      input: { type: 'string', description: 'Existing 3D file to convert, relative to the working directory. Give exactly one of script and input.' },
      outputs: { type: 'array', required: true, items: { type: 'string' }, description: `Files to write; the extension picks the format. Any of ${OUTPUT_FORMATS}. Existing files are overwritten.` },
      unit: UNIT_PARAMETER, scene: SCENE_PARAMETER, strict: STRICT_PARAMETER, pivot: PIVOT_PARAMETER, smooth: SMOOTH_PARAMETER,
      view: VIEW_PARAMETER, size: SIZE_PARAMETER,
      toUnit: { type: 'string', enum: [...UNITS], description: 'For input: the unit to write, converting from the input\'s unit.' },
      fromUnit: { type: 'string', enum: [...UNITS], description: 'For input: the unit of the input\'s numbers when its format does not say.' },
      merge: { type: 'boolean', description: 'For input: combine its parts into one mesh. Default: false.' },
      extrude: { type: 'number', description: 'For an .svg or .dxf input: the depth that turns the 2D outline into a solid, in the unit.' },
      section: { type: 'number', description: 'For .dxf and .svg outputs: write the 2D cross-section at this height instead of a 3D drawing.' },
      voxelResolution: { type: 'integer', description: 'For .vox outputs: voxels along the longest edge, 4 to 128. Default: 32.' },
    },
    output: { schema: RESULT_SCHEMA, render: (_args, value) => [...textBlocks(renderResult('Sculta exported', value)), ...imageBlocks(value)] },
    timeoutMs,
    async execute(args, exec) {
      if ((args.script === undefined) === (args.input === undefined)) fail('Give exactly one of script and input.')
      if (args.outputs.length === 0) fail('outputs is empty; name at least one file.')
      const root = await host.workingDirectory(exec)
      const { options, preview } = evalOptions(root, { ...args, critique: false })
      const { absolute, plan } = outputPlan(root, args.outputs)
      const script = args.script === undefined ? undefined : checkedScript(args.script)
      const input = args.input === undefined ? undefined : inside(root, args.input)
      const voxelResolution = args.voxelResolution === undefined ? undefined : checkedInteger(args.voxelResolution, 32, 'voxelResolution', 4, 128, fail)
      const convert: ConvertOptions = {
        merge: args.merge ?? false,
        ...args.fromUnit === undefined ? {} : { fromUnit: args.fromUnit },
        ...args.toUnit === undefined && args.unit === undefined ? {} : { toUnit: args.toUnit ?? args.unit },
        ...args.extrude === undefined ? {} : { extrude: args.extrude },
        ...args.section === undefined ? {} : { section: args.section },
        ...voxelResolution === undefined ? {} : { voxelResolution },
      }
      return await cleaningUp(absolute, async () => {
        const result = script === undefined
          ? await run(host, convertArguments(input ?? '', absolute, convert, preview), root, exec)
          : await run(host, evalArguments(options, plan, preview), root, exec, script)
        return await resultOf(surface, exec, result, absolute, plan.render)
      })
    },
  }), defineTool({
    name: 'sculta_inspect',
    description: 'Measure a model with Sculta: for a file (input), its parts\' size, volume, watertightness, non-manifold edges, genus, and detected features (planes, bores, bosses, symmetry, wall thickness); for a script, the same checks plus craftsmanship lint with a contact graph of the parts (intersecting, touching, near gap). Use it to verify a model before you call it done.',
    parameters: {
      input: { type: 'string', description: 'Existing mesh file to inspect, relative to the working directory. Give exactly one of input and script.' },
      script: { type: 'string', description: 'Sculta-Pipe source to evaluate and lint. Give exactly one of input and script.' },
      unit: UNIT_PARAMETER,
      profile: { type: 'string', enum: [...PROFILES], description: 'For a script: lint thresholds: general (default), mechanical, or print.' },
      scene: SCENE_PARAMETER,
    },
    output: { schema: INSPECT_SCHEMA, render: (_args, value) => textBlocks(value.report) },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if ((args.script === undefined) === (args.input === undefined)) fail('Give exactly one of input and script.')
      const root = await host.workingDirectory(exec)
      const { options } = evalOptions(root, { ...args, strict: false })
      if (args.script !== undefined) {
        const result = await run(host, lintArguments(options, args.profile ?? 'general'), root, exec, checkedScript(args.script))
        return { report: parseObservation(result.stdout).text, linted: true }
      }
      const result = await run(host, inspectArguments(inside(root, args.input ?? ''), args.unit), root, exec)
      return { report: parseObservation(result.stdout).text, linted: false }
    },
  }), defineTool({
    name: 'sculta_spec',
    description: 'The Sculta-Pipe language reference (about 500 tokens): primitives, operations, selectors, materials, and syntax. Read it before your first script. Pass topic for a deeper reference on one area.',
    parameters: { topic: { type: 'string', enum: ['deform', 'curves', 'uv', 'normals', 'remesh', 'scene'], description: 'A deeper reference: deform, curves, uv, normals, remesh, or scene. Default: the language overview.' } },
    output: { schema: SPEC_SCHEMA, render: (_args, value) => textBlocks(value.spec) },
    timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const result = await run(host, specArguments(args.topic), await host.workingDirectory(exec), exec)
      return { spec: result.stdout.trim() }
    },
  })]
}

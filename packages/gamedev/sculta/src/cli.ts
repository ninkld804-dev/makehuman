/**
 * The Sculta command line as the tools use it: which output files each extension means, the argument lists of
 * `eval`, `lint`, `inspect`, `convert`, and `spec`, one process per call, and the reading of the process's exit code and
 * text. Nothing here reads the plugin's configuration or the file system, so the argument lists are testable alone.
 * @module @deepseek-ai/dsh-sculta/src/cli
 */
import { spawn } from 'node:child_process'
import { extname } from 'node:path'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { ScultaError } from './errors.ts'

/** Mesh and scene formats that `sculta eval --out` and `sculta convert -o` write. */
export const MESH_EXTENSIONS = [
  'glb', 'gltf', 'obj', 'stl', '3mf', 'ply', 'usda', 'usdz', 'step', 'stp', 'dxf', 'vox', 'off', 'dae', 'amf', 'x3d', 'wrl',
] as const

/** One extension of {@link MESH_EXTENSIONS}. */
export type MeshExtension = typeof MESH_EXTENSIONS[number]

/** Extensions that Sculta writes only through a local Blender, which the tools do not use; the error names them. */
const BLENDER_ONLY_EXTENSIONS: readonly string[] = ['fbx', 'blend']

/** Camera views of a preview. */
export const VIEWS = ['quad', 'front', 'back', 'right', 'left', 'top', 'iso'] as const

/** One of {@link VIEWS}. */
export type View = typeof VIEWS[number]

/** Model units of `--unit`. */
export const UNITS = ['m', 'cm', 'mm', 'um', 'in', 'ft'] as const

/** One of {@link UNITS}. */
export type Unit = typeof UNITS[number]

/** Lint profiles of `sculta lint --profile`. */
export const PROFILES = ['general', 'mechanical', 'print'] as const

/** One of {@link PROFILES}. */
export type Profile = typeof PROFILES[number]

/** Pivot choices of `--pivot`. */
export const PIVOTS = ['origin', 'center', 'base'] as const

/** One of {@link PIVOTS}. */
export type Pivot = typeof PIVOTS[number]

/** Most pixels of a preview's edge that Sculta renders. */
export const MAX_PREVIEW_SIZE = 2048

/** The output files of one call, sorted by what writes them. */
export interface OutputPlan {
  /** Mesh and scene files, each written by `--out`. */
  readonly meshes: readonly string[]
  /** The PNG preview written by `--render`, if requested. */
  readonly render?: string
  /** The SVG blueprint written by `--draw`, if requested. */
  readonly draw?: string
}

/**
 * Sort output paths by the Sculta option that writes them: `.png` is a preview, `.svg` a blueprint, and the formats of
 * {@link MESH_EXTENSIONS} are meshes.
 * @param paths - absolute or relative output paths; the extension decides.
 * @returns the plan.
 * @throws ToolArgsError for an unsupported extension, such as `.fbx` or `.blend`, a second preview or blueprint, or a
 * path that appears twice.
 */
export function planOutputs(paths: readonly string[]): OutputPlan {
  const meshes: string[] = []
  let render: string | undefined
  let draw: string | undefined
  const seen = new Set<string>()
  for (const path of paths) {
    if (seen.has(path)) throw new ToolArgsError([`${path} appears twice in the output paths.`])
    seen.add(path)
    const extension = extname(path).slice(1).toLowerCase()
    if (extension === 'png') {
      if (render !== undefined) throw new ToolArgsError([`Only one .png preview per call; got ${render} and ${path}.`])
      render = path
    } else if (extension === 'svg') {
      if (draw !== undefined) throw new ToolArgsError([`Only one .svg blueprint per call; got ${draw} and ${path}.`])
      draw = path
    } else if ((MESH_EXTENSIONS as readonly string[]).includes(extension)) {
      meshes.push(path)
    } else if (BLENDER_ONLY_EXTENSIONS.includes(extension)) {
      throw new ToolArgsError([`Sculta cannot write .${extension} without Blender: export a .glb or .gltf with Sculta and use the blender_* tools for .${extension}.`])
    } else {
      throw new ToolArgsError([`${path} has no supported extension; use ${[...MESH_EXTENSIONS, 'png', 'svg'].map(value => `.${value}`).join(', ')}.`])
    }
  }
  return { meshes, ...render === undefined ? {} : { render }, ...draw === undefined ? {} : { draw } }
}

/** Options that `eval`, `lint`, and `render` share. */
export interface EvalOptions {
  /** Model unit of the script; Sculta's default is metres. */
  readonly unit?: Unit
  /** Reject results that are not watertight; Sculta's default and this plugin's. */
  readonly strict: boolean
  /** Export, render, and draw every named part instead of the last modified one. */
  readonly scene: boolean
  /** Append the craftsmanship lint to the observation. */
  readonly critique: boolean
  /** Default glTF node origin of every part. */
  readonly pivot?: Pivot
  /** Auto-smooth angle in degrees; 0 is flat. */
  readonly smooth?: number
  /** Folder whose files a script may import: the Session's working directory. */
  readonly fsRoot: string
}

/** Preview options. */
export interface PreviewOptions {
  /** Camera view; Sculta's default is `quad`. */
  readonly view?: View
  /** Edge of the PNG in pixels. */
  readonly size?: number
}

function sharedEvalFlags(options: EvalOptions): string[] {
  return [
    options.strict ? '--strict' : '--no-strict',
    ...options.unit === undefined ? [] : ['--unit', options.unit],
    '--fs-root', options.fsRoot,
    ...options.scene ? ['--scene'] : [],
    ...options.critique ? ['--critique'] : [],
    ...options.pivot === undefined ? [] : ['--pivot', options.pivot],
    ...options.smooth === undefined ? [] : ['--smooth', String(options.smooth)],
  ]
}

function previewFlags(preview: PreviewOptions): string[] {
  return [...preview.view === undefined ? [] : ['--view', preview.view], ...preview.size === undefined ? [] : ['--size', String(preview.size)]]
}

/**
 * Arguments of `sculta eval` for a script on standard input.
 * @param options - evaluation options.
 * @param plan - the files to write.
 * @param preview - view and size of the PNG.
 * @returns the argument list, ending with `-` so the script is read from standard input.
 */
export function evalArguments(options: EvalOptions, plan: OutputPlan, preview: PreviewOptions): string[] {
  return [
    'eval', ...sharedEvalFlags(options),
    ...plan.meshes.flatMap(path => ['--out', path]),
    ...plan.render === undefined ? [] : ['--render', plan.render, ...previewFlags(preview)],
    ...plan.draw === undefined ? [] : ['--draw', plan.draw],
    '-',
  ]
}

/**
 * Arguments of `sculta render` for a script on standard input.
 * @param options - evaluation options.
 * @param output - absolute path of the PNG.
 * @param preview - view and size.
 * @returns the argument list.
 */
export function renderArguments(options: EvalOptions, output: string, preview: PreviewOptions): string[] {
  return ['render', ...sharedEvalFlags(options), ...previewFlags(preview), '--out', output, '-']
}

/**
 * Arguments of `sculta lint` for a script on standard input.
 * @param options - evaluation options.
 * @param profile - lint profile.
 * @returns the argument list.
 */
export function lintArguments(options: EvalOptions, profile: Profile): string[] {
  return ['lint', ...sharedEvalFlags({ ...options, critique: false }), '--profile', profile, '-']
}

/**
 * Arguments of `sculta inspect` for a mesh file.
 * @param file - absolute path.
 * @param unit - unit that the file's numbers are in.
 * @returns the argument list; the path is absolute, so it never starts with a dash, and `inspect` takes no `--`.
 */
export function inspectArguments(file: string, unit: Unit | undefined): string[] {
  return ['inspect', ...unit === undefined ? [] : ['--unit', unit], file]
}

/** Options of a conversion. */
export interface ConvertOptions {
  /** Unit of the input's numbers; Sculta guesses from the format when undefined. */
  readonly fromUnit?: Unit
  /** Unit of the outputs' numbers. */
  readonly toUnit?: Unit
  /** Combine the parts of the input into one mesh. */
  readonly merge: boolean
  /** Depth that turns a 2D `.svg` or `.dxf` input into a solid. */
  readonly extrude?: number
  /** Height of a 2D cross-section written to `.dxf` or `.svg`. */
  readonly section?: number
  /** Voxels along the longest edge for `.vox` output, from 4 to 128. */
  readonly voxelResolution?: number
}

/**
 * Arguments of `sculta convert`.
 * @param input - absolute path of the input file.
 * @param outputs - absolute paths of the files to write, whose extensions pick the formats.
 * @param options - conversion options.
 * @param preview - view and size of a `.png` output.
 * @returns the argument list.
 */
export function convertArguments(input: string, outputs: readonly string[], options: ConvertOptions, preview: PreviewOptions): string[] {
  return [
    'convert',
    ...options.fromUnit === undefined ? [] : ['--from-unit', options.fromUnit],
    ...options.toUnit === undefined ? [] : ['--to-unit', options.toUnit],
    ...options.merge ? ['--merge'] : [],
    ...options.extrude === undefined ? [] : ['--extrude', String(options.extrude)],
    ...options.section === undefined ? [] : ['--section', String(options.section)],
    ...options.voxelResolution === undefined ? [] : ['--voxel-res', String(options.voxelResolution)],
    ...previewFlags(preview),
    ...outputs.flatMap(path => ['--out', path]),
    '--', input,
  ]
}

/**
 * Arguments of `sculta spec`.
 * @param topic - progressive topic such as `deform`, or undefined for the language reference.
 * @returns the argument list.
 */
export function specArguments(topic: string | undefined): string[] {
  return ['spec', ...topic === undefined ? [] : [topic]]
}

/** What Sculta printed about an evaluation. */
export interface Observation {
  /** Whether the first line is `OK`. */
  readonly ok: boolean
  /** Parts in the scene, from the first line. */
  readonly parts: number | undefined
  /** Milliseconds Sculta reports for the evaluation. */
  readonly elapsedMs: number | undefined
  /** The report, trimmed. */
  readonly text: string
}

/**
 * Read an observation. Sculta's text starts with `OK [<ms>ms] parts=<n>` and lists each part.
 * @param stdout - the process's standard output.
 * @returns the fields of the first line and the whole text.
 */
export function parseObservation(stdout: string): Observation {
  const text = stdout.trim()
  const first = text.split('\n', 1)[0] ?? ''
  const elapsed = /\[([\d.]+)ms\]/u.exec(first)?.[1]
  const parts = /\bparts=(\d+)/u.exec(first)?.[1]
  return {
    ok: text.startsWith('OK'),
    parts: parts === undefined ? undefined : Number(parts),
    elapsedMs: elapsed === undefined ? undefined : Number(elapsed),
    text,
  }
}

/** Exit status and text of one Sculta process. */
export interface ProcessResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Limits and input of one process. */
export interface ProcessOptions {
  /** Working directory. */
  readonly cwd: string
  /** Text written to standard input, then closed. */
  readonly stdin?: string
  /** Cancellation. */
  readonly signal: AbortSignal
  /** Time limit in milliseconds. */
  readonly timeoutMs: number
  /** Most bytes of standard output plus standard error. */
  readonly maxOutputBytes: number
}

/**
 * Run one Sculta process to its end.
 * @param executable - absolute path of the executable.
 * @param args - argument list.
 * @param options - input and limits.
 * @returns the exit code and both texts.
 * @throws ScultaError `SCULTA_START_FAILED` when the process cannot start, `SCULTA_TIMED_OUT` after the time limit,
 * `SCULTA_OUTPUT_TOO_LARGE` after too much output; the call's abort reason when it was cancelled.
 */
export async function runProcess(executable: string, args: readonly string[], options: ProcessOptions): Promise<ProcessResult> {
  options.signal.throwIfAborted()
  return await new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(executable, args, { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let failure: Error | undefined
    const end = (error: Error): void => {
      failure ??= error
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => { end(new ScultaError(`Sculta ran longer than ${options.timeoutMs} ms and was ended; simplify the script or lower segs, subdivisions, and pattern counts.`, 'SCULTA_TIMED_OUT')) }, options.timeoutMs)
    const abort = (): void => { end(options.signal.reason instanceof Error ? options.signal.reason : new Error('aborted')) }
    options.signal.addEventListener('abort', abort, { once: true })
    const collect = (into: Buffer[]) => (chunk: Buffer): void => {
      size += chunk.length
      if (size > options.maxOutputBytes) end(new ScultaError(`Sculta printed more than ${options.maxOutputBytes} bytes and was ended.`, 'SCULTA_OUTPUT_TOO_LARGE'))
      else into.push(chunk)
    }
    child.stdout.on('data', collect(out))
    child.stderr.on('data', collect(err))
    child.stdout.on('error', (error) => { end(new ScultaError(`Cannot read Sculta's output: ${error.message}`, 'SCULTA_START_FAILED', { cause: error })) })
    child.stderr.on('error', (error) => { end(new ScultaError(`Cannot read Sculta's output: ${error.message}`, 'SCULTA_START_FAILED', { cause: error })) })
    child.once('error', (error) => {
      failure ??= new ScultaError(`Cannot start Sculta at ${executable}: ${error.message}`, 'SCULTA_START_FAILED', { cause: error })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      options.signal.removeEventListener('abort', abort)
      if (failure !== undefined) reject(failure)
      else resolve({ code: code ?? 1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })
    })
    child.stdin.on('error', (error) => {
      // A process that exits without reading its input closes the pipe (EPIPE); its exit code says why.
      void error
    })
    child.stdin.end(options.stdin ?? '')
  })
}

/** Longest report text that a failure message carries. */
const MAX_FAILURE_CHARS = 4000

/**
 * Turn a nonzero exit into the error it means; a zero exit passes.
 * @param result - the process's result.
 * @returns undefined for exit code 0.
 * @throws ScultaError `SCULTA_STRICT_FAILED` for exit code 3, `SCULTA_USAGE` for 2, and `SCULTA_SCRIPT_FAILED` otherwise,
 * with Sculta's own text.
 */
export function checkExit(result: ProcessResult): void {
  if (result.code === 0) return
  const text = [result.stderr, result.stdout].map(value => value.trim()).filter(value => value !== '').join('\n')
  const shown = text.length > MAX_FAILURE_CHARS ? `${text.slice(0, MAX_FAILURE_CHARS)}…` : text
  if (result.code === 3) {
    throw new ScultaError(`Strict evaluation rejected the result and wrote nothing:\n${shown}\nFix the geometry, or pass strict: false to look at the result anyway.`, 'SCULTA_STRICT_FAILED')
  }
  if (result.code === 2) throw new ScultaError(`Sculta rejected the arguments:\n${shown}`, 'SCULTA_USAGE')
  throw new ScultaError(`Sculta failed (exit code ${result.code}):\n${shown}`, 'SCULTA_SCRIPT_FAILED')
}

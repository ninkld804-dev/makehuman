/**
 * `build_models`: its argument checks and default paths, the spec that each run reads, the result of each way a run
 * ends, the pictures and the sheet, the hand-overs of built models for their upload, the copies of sources from outside
 * the game, the call's time, cancellation, and the runs of two calls at once within the server's places. Most specs
 * stand in for the script runs; the last ones run a Node stand-in of the driver through the real script runs.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { TOOL_CALL_RESERVE_MS, type AppToolDependencies, type MachineResources } from '@deepseek-ai/dsh-app-mcp'
import { SHEETS_GITIGNORE } from '@deepseek-ai/dsh-game-mcp/kit'
import type { ScriptLaunch } from '../src/environment.ts'
import {
  BUILD_MODEL_SCRIPT, MODELS_FOLDER, PICTURE_VIEWS, SourceCopies, buildModelsText, buildModelsTool, importedModules, placeCopies,
  planModels, type BuildModelsOptions, type ModelOutcome, type ModelReport, type ModelSpec, type SheetSpec,
} from '../src/models.ts'
import { MODEL_UPLOADS_FOLDER, ModelHandOvers, type QueuedModel } from '../src/model-uploads.ts'
import { BlenderScripts, type ScriptCall, type ScriptCallReport, type ScriptRunReport } from '../src/scripts.ts'
import type { BlenderServerOptions } from '../src/types.ts'

const FAKE_BUILD = fileURLToPath(new URL('fixtures/fake-build.mjs', import.meta.url))
const MAX_TIMEOUT_MS = 900_000 - TOOL_CALL_RESERVE_MS
const signal = new AbortController().signal
/** The default Config's options of build_models. */
const OPTIONS: BuildModelsOptions = { modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000, modelUploads: false }
/** The hand-overs of a tool whose calls hand over no model, as without modelUploads. */
const NO_HAND_OVERS: Pick<ModelHandOvers, 'start'> = { start: () => { throw new Error('this spec hands over no model') } }
/** What follows each reason why a sheet was not made, except that no model was built. */
const AGAIN = ' To make it, call build_models again with one of these models, sheet, and the other .glb files in sheet_with.'

let root = ''
let dataRoot = ''
/** The folder of the model scripts, in a game project's source folder. */
let source = ''
/** The game project's folder of .glb files. */
let models = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-blender-models-'))
  dataRoot = join(root, 'data')
  source = join(root, 'game', 'assets', 'blend', 'props')
  models = join(root, 'game', 'assets', 'models', 'props')
  await mkdir(source, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

/** Write a model script into the source folder; its text is what the stand-in of the driver reads as its plan. */
async function script(name: string, plan: object = {}): Promise<string> {
  const path = join(source, `${name}.py`)
  await writeFile(path, JSON.stringify(plan))
  return path
}

/** A model of the call: its script in the source folder and its .glb in the models folder. */
async function model(name: string, plan: object = {}): Promise<{ script: string; glb: string }> {
  return { script: await script(name, plan), glb: join(models, `${name}.glb`) }
}

/** The bytes of a stand-in picture: a JPEG header and the name of what it shows. */
function jpeg(name: string): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from(name)])
}

/** A model's measurements, with `fields` over plain values. */
function report(name: string, fields: Partial<ModelReport> = {}): ModelReport {
  return {
    name, seconds: 12.5, blender: '5.2.3', size: [1, 1, 1], lowest: 0, triangles: 1200, glb_bytes: 512 * 1024,
    textures: [{ name, size: 1024, maps: ['color', 'normal', 'roughness+metallic'], pixels_per_meter: 512 }],
    materials: [{ name, kind: 'atlas' }], colors: [], parts: [{ name: 'Body', parent: null, pivot: [0, 0, 0], triangles: 1200 }],
    empties: [], collisions: [], tile: null, animations: [], notes: [], ...fields,
  }
}

/** The spec a run reads, either kind. */
type RunSpec = ModelSpec | SheetSpec

/** How a stand-in run ends: the files it writes into its `files` folder, and its report's fields over a finished run's. */
type RunEnding = (spec: RunSpec, files: string) => Promise<Partial<ScriptRunReport>>

/** A run that built its model, or rendered its sheet, as the driver does. */
const done: RunEnding = async (spec, files) => {
  if (spec.mode === 'sheet') {
    await writeFile(join(files, 'report.json'), JSON.stringify({
      png: spec.png, width: 1500, height: 750, columns: spec.columns, models: spec.models.map(entry => entry.name),
    }))
    await writeFile(join(files, 'sheet.jpg'), jpeg('sheet'))
  } else {
    await writeFile(join(files, 'report.json'), JSON.stringify(report(spec.name)))
    await writeFile(join(files, 'picture.jpg'), jpeg(spec.name))
  }
  return { exitCode: 0 }
}

/** A run whose script raised, as the driver reports it. */
function raised(message: string, where: Partial<{ file: string | null; line: number | null; code: string | null }> = {}): RunEnding {
  return async (spec, files) => {
    const file = spec.mode === 'model' ? spec.script : null
    await writeFile(join(files, 'error.json'), JSON.stringify({ name: null, type: 'ValueError', message, file, line: 4, code: 'grip = cylinder()', ...where }))
    return { status: 'failed', exitCode: 1, lastLine: 'Traceback (most recent call last):' }
  }
}

/** The tool's data directory and the default Config's budgets, or a call's time of `maxTimeoutMs`; each spec passes the script runs. */
function toolDependencies(maxTimeoutMs = MAX_TIMEOUT_MS): AppToolDependencies {
  return {
    call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot, requestTimeoutMs: 600_000, maxTimeoutMs,
  }
}

/**
 * The tool with script runs that read each run's spec, end each run as `ending` says for its spec, and record every
 * call with the specs its runs read. The script runs delete a call's run folders once the tool has read them, as a newer
 * call may. The tools of one server share `copies` and `handOvers`.
 */
function harness(
  ending: RunEnding = done, notes: readonly string[] = [], options: BuildModelsOptions = OPTIONS, copies = new SourceCopies(),
  handOvers: Pick<ModelHandOvers, 'start'> = new ModelHandOvers(dataRoot),
) {
  const calls: { call: ScriptCall; specs: RunSpec[] }[] = []
  const tool = buildModelsTool(toolDependencies(), {
    async runAndRead<T>(call: ScriptCall, _signal: AbortSignal, read: (report: ScriptCallReport) => Promise<T>): Promise<T> {
      const specs = await Promise.all(call.runs.map(async run => JSON.parse(await readFile(run.args[0]!, 'utf8')) as RunSpec))
      calls.push({ call, specs })
      const runs: ScriptRunReport[] = []
      for (const [index, spec] of specs.entries()) {
        const folder = await mkdtemp(join(root, 'run-'))
        await mkdir(join(folder, 'files'))
        const request = call.runs[index]!
        runs.push({
          ...request.name === undefined ? {} : { name: request.name }, args: request.args, folder, status: 'finished', durationMs: 1000,
          limitMs: call.timeoutMs, files: [], totalFiles: 0, ...await ending(spec, join(folder, 'files')),
        })
      }
      try {
        return await read({
          script: call.script, runtime: 'the bpy module that WASD Engine ships', resultsDir: root, parallel: Math.min(4, call.runs.length),
          durationMs: 1000, notes, runs, output: 'Blender 5.2.3 (hash 1e2b4a) Read prefs: BLENDER OUTPUT', omittedLines: 0,
        })
      } finally {
        await Promise.all(runs.map(async (run) => { await rm(run.folder, { recursive: true, force: true }) }))
      }
    },
  }, options, copies, handOvers)
  const schema = z.object(tool.input)
  return { calls, schema, tool, run: async (args: Record<string, unknown>) => await tool.run(args, signal) }
}

/** The text of a picture's bytes after its JPEG header, which names what the stand-in picture shows. */
function shown(images: readonly { readonly data?: Uint8Array | undefined }[] | undefined): string[] {
  return (images ?? []).map(image => Buffer.from(image.data!.subarray(4)).toString())
}

describe('arguments', () => {
  it('bounds the models, their arguments, the sheet files, and the time limit', () => {
    const { schema } = harness()
    const one = { script: '/g/rat.py', glb: '/g/rat.glb' }
    const many = (count: number) => Array.from({ length: count }, (_, index) => ({ script: `/g/${String(index)}.py`, glb: `/g/${String(index)}.glb` }))
    expect(schema.safeParse({ models: [one] }).success).toBe(true)
    expect(schema.safeParse({ models: [] }).success).toBe(false)
    expect(schema.safeParse({ models: many(16) }).success).toBe(true)
    expect(schema.safeParse({ models: many(17) }).success).toBe(false)
    expect(schema.safeParse({ models: [{ ...one, args: Array.from({ length: 16 }, () => '--big') }] }).success).toBe(true)
    expect(schema.safeParse({ models: [{ ...one, args: Array.from({ length: 17 }, () => '--big') }] }).success).toBe(false)
    expect(schema.safeParse({ models: [one], sheet: '/g/sheet.png', sheet_with: Array.from({ length: 24 }, (_, index) => `/g/${String(index)}.glb`) }).success).toBe(true)
    expect(schema.safeParse({ models: [one], sheet: '/g/sheet.png', sheet_with: Array.from({ length: 25 }, (_, index) => `/g/${String(index)}.glb`) }).success).toBe(false)
    expect(schema.safeParse({ models: [one], timeout_seconds: 10 }).success).toBe(true)
    expect(schema.safeParse({ models: [one], timeout_seconds: 9 }).success).toBe(false)
    expect(schema.safeParse({ models: [one], timeout_seconds: 870 }).success).toBe(true)
    // A model may take no longer than the whole call.
    expect(schema.safeParse({ models: [one], timeout_seconds: 871 }).success).toBe(false)
    expect(schema.safeParse({ models: [one], timeout_seconds: 30.5 }).success).toBe(false)
    expect(schema.safeParse({ models: [one], pictures: false }).success).toBe(true)
    expect(schema.safeParse({ models: [{ ...one, replace: true }] }).success).toBe(true)
    expect(schema.safeParse({ models: [{ ...one, replace: 'yes' }] }).success).toBe(false)
  })

  it('takes absolute paths that end in the right extension, in any letter case', () => {
    const { schema } = harness()
    const valid = (fields: Record<string, unknown>, top: Record<string, unknown> = {}): boolean =>
      schema.safeParse({ models: [{ script: '/g/rat.py', glb: '/g/rat.glb', ...fields }], ...top }).success
    expect(valid({ script: '/g/Rat.PY', glb: '/g/Rat.GLB', blend: '/g/Rat.Blend' }, { sheet: '/g/Sheet.PNG' })).toBe(true)
    expect(valid({ script: 'rat.py' })).toBe(false)
    expect(valid({ script: '/g/rat.txt' })).toBe(false)
    expect(valid({ glb: '/g/rat.gltf' })).toBe(false)
    expect(valid({ glb: 'models/rat.glb' })).toBe(false)
    expect(valid({ blend: '/g/rat.blend1' })).toBe(false)
    expect(valid({}, { sheet: '/g/sheet.jpg' })).toBe(false)
    expect(valid({}, { sheet: 'sheet.png' })).toBe(false)
    expect(valid({}, { sheet: '/g/sheet.png', sheet_with: ['/g/old.blend'] })).toBe(false)
  })

  it('saves each .blend beside its script unless the model names one, with the measurements beside the .blend', () => {
    expect(planModels({
      models: [
        { script: '/game/assets/blend/props/rat.py', glb: '/game/assets/models/enemies/rat.glb', args: ['--big'] },
        {
          script: '/game/assets/blend/props/crate.py', glb: '/game/assets/models/props/Crate.v2.glb', blend: '/game/assets/blend/kit/crate.blend',
          replace: true,
        },
      ],
    })).toEqual([
      {
        name: 'rat', script: '/game/assets/blend/props/rat.py', glb: '/game/assets/models/enemies/rat.glb', blend: '/game/assets/blend/props/rat.blend',
        report: '/game/assets/blend/props/rat.json', args: ['--big'], replace: false,
      },
      {
        name: 'Crate.v2', script: '/game/assets/blend/props/crate.py', glb: '/game/assets/models/props/Crate.v2.glb',
        blend: '/game/assets/blend/kit/crate.blend', report: '/game/assets/blend/kit/crate.json', args: [], replace: true,
      },
    ])
  })

  it('refuses two models that would write one .glb or .blend file, however their paths spell it', () => {
    expect(() => planModels({ models: [{ script: '/g/a.py', glb: '/g/models/rat.glb' }, { script: '/g/b.py', glb: '/g/models/../models/Rat.GLB' }] }))
      .toThrow('Two models have the same .glb path /g/models/../models/Rat.GLB: give each model its own.')
    // One script built twice with other arguments saves its default .blend twice.
    expect(() => planModels({ models: [{ script: '/g/rat.py', glb: '/g/rat.glb' }, { script: '/g/rat.py', glb: '/g/big-rat.glb', args: ['--big'] }] }))
      .toThrow('Two models would save the same .blend file /g/rat.blend: give each model its own blend path.')
    expect(() => planModels({ models: [{ script: '/g/a.py', glb: '/g/a.glb', blend: '/g/x.blend' }, { script: '/g/b.py', glb: '/g/b.glb', blend: '/g/X.BLEND' }] }))
      .toThrow('Two models would save the same .blend file /g/X.BLEND')
  })

  it('refuses missing scripts and sheet_with without sheet before any run', async () => {
    const { calls, run } = harness()
    const rat = await model('rat')
    await mkdir(join(source, 'folder.py'))
    const gone = join(source, 'gone.py')
    await expect(run({ models: [rat, { script: gone, glb: join(models, 'gone.glb') }, { script: join(source, 'folder.py'), glb: join(models, 'folder.glb') }] }))
      .rejects.toThrow(`These scripts do not exist: ${gone}, ${join(source, 'folder.py')}.`)
    const old = join(models, 'old.glb')
    await expect(run({ models: [rat], sheet_with: [old] })).rejects.toThrow('sheet_with adds models to the sheet: set sheet too.')
    await expect(run({ models: [rat, { ...rat, glb: join(models, 'RAT.glb') }] })).rejects.toThrow('Two models have the same .glb path')
    expect(calls).toEqual([])
  })
})

describe('runs', () => {
  it('builds every model in one call of the script runs, each run reading its spec, and shows the pictures in order', async () => {
    const { calls, run } = harness()
    const rat = await model('rat')
    const crate = await model('crate')
    const blend = join(root, 'game', 'assets', 'blend', 'kit', 'crate.blend')
    const result = await run({ models: [{ ...rat, args: ['--big', ''] }, { ...crate, blend, replace: true }] })
    expect(calls).toHaveLength(1)
    const { call, specs } = calls[0]!
    // The call's time counts from the start of the tool's call.
    expect(call).toMatchObject({ timeoutMs: 300_000, callTimeoutMs: MAX_TIMEOUT_MS })
    expect(call.startedAt).toBeLessThanOrEqual(Date.now())
    expect(call.startedAt).toBeGreaterThan(Date.now() - 60_000)
    expect(call.runs.map(entry => entry.name)).toEqual(['rat', 'crate'])
    // The runs read a copy of the driver under the data directory, which Blender can open in a packaged app.
    expect(basename(call.script)).toBe('wasd_build_model.py')
    expect(dirname(dirname(call.script))).toBe(await realpath(join(dataRoot, 'payload')))
    expect(await readFile(call.script, 'utf8')).toBe(await readFile(fileURLToPath(BUILD_MODEL_SCRIPT), 'utf8'))
    expect(specs).toEqual([
      {
        mode: 'model', name: 'rat', script: rat.script, args: ['--big', ''], glb: rat.glb, blend: join(source, 'rat.blend'),
        report: join(source, 'rat.json'), replace: false, picture: { edge: 384 },
      },
      {
        mode: 'model', name: 'crate', script: crate.script, args: [], glb: crate.glb, blend, report: blend.replace(/\.blend$/u, '.json'), replace: true,
        picture: { edge: 384 },
      },
    ])
    // The spec files live only while their runs read them.
    expect(await readdir(join(dataRoot, MODELS_FOLDER))).toEqual([])
    expect(result.isError).toBeUndefined()
    expect(shown(result.images)).toEqual(['rat', 'crate'])
    expect(result.images?.map(image => image.mimeType)).toEqual(['image/jpeg', 'image/jpeg'])
    expect(result.text).toMatch(/^Built 2 of 2 models in \d+ s, 2 at a time \(Blender 5\.2\.3\)\. Sizes and positions are in meters/u)
    expect(result.text).toContain('\n\nrat  1.00 x 1.00 x 1.00 m (w x h x d)  1,200 triangles  .glb 512.0 KiB\n')
    expect(result.text.endsWith(`beside it. Pictures follow in this order: rat, crate. ${PICTURE_VIEWS}`)).toBe(true)
    expect(result.text).not.toContain('BLENDER OUTPUT')
  })

  it('gives each model the time limit the call names', async () => {
    const { calls, run } = harness()
    await run({ models: [await model('rat')], timeout_seconds: 45 })
    expect(calls[0]?.call.timeoutMs).toBe(45_000)
  })

  it('takes the time limit of a model, the edge of its picture\'s views, and the sheet\'s pixels from the options', async () => {
    const options = { modelTimeoutMs: 120_000, modelPictureEdge: 256, sheetMaxPixels: 500_000, modelUploads: false }
    const { calls, run, schema } = harness(done, [], options)
    expect(z.toJSONSchema(schema)).toMatchObject({
      properties: { timeout_seconds: { description: 'Seconds one model may take before it is stopped (default 120).' } },
    })
    await run({ models: [await model('rat')], sheet: join(root, 'sheet.png') })
    expect(calls[0]?.call.timeoutMs).toBe(120_000)
    expect(calls[0]?.specs[0]).toMatchObject({ picture: { edge: 256 } })
    expect(calls[1]?.specs[0]).toMatchObject({ mode: 'sheet', max_pixels: 500_000 })
  })

  it('reports a model whose script failed, ran out of its time or the call\'s, also with time to load Blender first, crashed, or did not start, and builds the others', async () => {
    const ending: RunEnding = async (spec, files) => {
      switch (spec.mode === 'model' ? spec.name : 'sheet') {
        case 'cleaver':
          return await raised('material: unknown kind \'leathr\'.')(spec, files)
        case 'lamp':
          return await raised('finish: the scene has no mesh.', { file: null, line: null, code: null })(spec, files)
        case 'rat':
          return { status: 'timed-out', durationMs: 300_040, limitMs: 300_000, lastLine: 'Fra:1 Mem:1.2G | Baking 3 / 4' }
        case 'elk':
          // The run started with 120 s left of the call's time, less than a model's limit.
          return { status: 'timed-out', durationMs: 120_030, limitMs: 120_000, lastLine: 'Baking 1 / 4' }
        case 'yak':
          // A first run of the runtime had 150 s to load Blender beyond the model's limit.
          return { status: 'timed-out', durationMs: 450_020, limitMs: 450_000, loadMs: 150_000, lastLine: 'Baking 2 / 4' }
        case 'owl':
          // The call's time cut short a first run's limit with its time to load Blender, though it was above the model's.
          return { status: 'timed-out', durationMs: 400_010, limitMs: 400_000, loadMs: 150_000 }
        case 'boar':
          return { status: 'failed', exitCode: 139, lastLine: 'Segmentation fault: 11' }
        case 'bat':
          return { status: 'failed', signal: 'SIGKILL' }
        case 'imp':
          return { status: 'not-started', reason: 'The call\'s 870 seconds ran out before the run could start.', durationMs: 0, limitMs: 0 }
        case 'wisp':
          return { status: 'not-started', durationMs: 0, limitMs: 0 }
        default:
          // A run whose driver wrote the report and that crashed only on the way out still built its model.
          return { ...await done(spec, files), status: 'failed', exitCode: 134 }
      }
    }
    const { run } = harness(ending)
    const names = ['hearth', 'cleaver', 'lamp', 'rat', 'elk', 'yak', 'owl', 'boar', 'bat', 'imp', 'wisp']
    const result = await run({ models: await Promise.all(names.map(async name => await model(name))) })
    expect(result.isError).toBeUndefined()
    expect(shown(result.images)).toEqual(['hearth'])
    const lines = result.text.split('\n')
    expect(lines[0]).toMatch(/^Built 1 of 11 models in \d+ s, 4 at a time \(Blender 5\.2\.3\)\./u)
    expect(lines.slice(3)).toEqual([
      '  textures: hearth 1024 (color, normal, roughness+metallic) at 512 px/m',
      '  parts: Body 0 0 0',
      'cleaver  FAILED at cleaver.py line 4: ValueError: material: unknown kind \'leathr\'.',
      '    grip = cylinder()',
      '  No file was written for this model.',
      'lamp  FAILED: ValueError: finish: the scene has no mesh.',
      '  No file was written for this model.',
      'rat  TIMED OUT after 300 s; last line: Fra:1 Mem:1.2G | Baking 3 / 4',
      'elk  STOPPED after 120 s, when the call\'s 870 seconds ran out; last line: Baking 1 / 4',
      'yak  TIMED OUT after 450 s; last line: Baking 2 / 4',
      'owl  STOPPED after 400 s, when the call\'s 870 seconds ran out',
      'boar  FAILED: Blender exited with code 139 before the model was finished; last line: Segmentation fault: 11',
      'bat  FAILED: Blender was stopped by SIGKILL before the model was finished',
      'imp  NOT BUILT: The call\'s 870 seconds ran out before the run could start.',
      'wisp  NOT BUILT: no reason was given',
      '',
      'Each .glb is at its glb path; its .blend is at its blend path, by default beside the script, with a .json of these measurements '
        + `beside it. Build the stopped models again in a call with fewer models. Pictures follow in this order: hearth. ${PICTURE_VIEWS}`,
    ])
    expect(result.text).not.toContain('BLENDER OUTPUT')
    expect(result.text).not.toContain('Traceback')
  })

  it('names a failure in a file without its line', async () => {
    const { run } = harness(raised('could not read the script', { file: '/g/assets/blend/props/rat.py', line: null, code: null }))
    const result = await run({ models: [await model('rat')] })
    expect(result.text).toContain('\nrat  FAILED at rat.py: ValueError: could not read the script\n')
  })

  it('fails only the model whose run left a report or error that is not the driver\'s JSON, and builds the others', async () => {
    const ending: RunEnding = async (spec, files) => {
      switch (spec.mode === 'model' ? spec.name : 'sheet') {
        case 'nan':
          // JSON.parse refuses the NaN that Python's json module writes by default.
          await writeFile(join(files, 'report.json'), JSON.stringify(report('nan')).replace('[1,1,1]', '[NaN,1,1]'))
          await writeFile(join(files, 'picture.jpg'), jpeg('nan'))
          return { exitCode: 0 }
        case 'short':
          await writeFile(join(files, 'report.json'), JSON.stringify({ ...report('short'), size: [1, 1] }))
          await writeFile(join(files, 'picture.jpg'), jpeg('short'))
          return { exitCode: 0 }
        case 'garbled':
          await writeFile(join(files, 'error.json'), '{"type": "ValueError", "mess')
          return { status: 'failed', exitCode: 1 }
        case 'odd':
          await writeFile(join(files, 'error.json'), JSON.stringify({ type: 'ValueError' }))
          return { status: 'failed', exitCode: 1 }
        default:
          return await done(spec, files)
      }
    }
    const { calls, run } = harness(ending)
    const names = ['rat', 'nan', 'short', 'garbled', 'odd']
    const result = await run({ models: await Promise.all(names.map(async name => await model(name))), sheet: join(root, 'sheet.png') })
    expect(result.isError).toBeUndefined()
    expect(shown(result.images)).toEqual(['rat', 'sheet'])
    expect(calls[1]?.specs[0]).toMatchObject({ mode: 'sheet', models: [{ name: 'rat' }] })
    const lines = result.text.split('\n')
    expect(lines[0]).toMatch(/^Built 1 of 5 models in /u)
    const first = lines.findIndex(line => line.startsWith('nan  '))
    const failures = lines.slice(first, lines.indexOf('', first))
    expect(failures).toHaveLength(8)
    expect(failures[0]).toMatch(/^nan {2}FAILED: the build's report\.json could not be read: .*JSON/u)
    expect(failures.slice(1)).toEqual([
      '  Its .glb and .blend were written; its measurements are in the .json beside the .blend.',
      'short  FAILED: the build\'s report.json could not be read: size: Too small: expected array to have >=3 items',
      '  Its .glb and .blend were written; its measurements are in the .json beside the .blend.',
      expect.stringMatching(/^garbled {2}FAILED: the build's error\.json could not be read: /u),
      '  No file was written for this model.',
      'odd  FAILED: the build\'s error.json could not be read: message: Invalid input: expected string, received undefined',
      '  No file was written for this model.',
    ])
  })

  it('is an error result when no model was built, and makes no sheet then', async () => {
    const { calls, run } = harness(raised('material: unknown kind \'leathr\'.'))
    const result = await run({ models: [await model('cleaver')], sheet: join(root, 'sheet.png') })
    expect(result.isError).toBe(true)
    expect(result.failure).toBe('SCRIPT_ERROR')
    expect(result.images).toEqual([])
    expect(calls).toHaveLength(1)
    expect(result.text).toMatch(/^Built 0 of 1 model in \d+ s, 1 at a time\. Sizes and positions/u)
    expect(result.text.endsWith('  No file was written for this model.\n\nThe sheet was not made: no model was built.')).toBe(true)
    const quiet = harness(async () => ({ status: 'timed-out', durationMs: 300_000, limitMs: 300_000 }))
    const timedOut = await quiet.run({ models: [await model('rat')] })
    expect(timedOut).toMatchObject({ isError: true, images: [] })
    expect(timedOut.failure).toBeUndefined()
    expect(timedOut.text.endsWith('\n\nrat  TIMED OUT after 300 s')).toBe(true)
  })

  it('names the failure SCRIPT_ERROR only when the script of every model raised', async () => {
    // The driver's error.json names no file for a failure outside the model's script, such as a refused replacement.
    const outside: RunEnding = async (spec, files) => spec.mode === 'model' && spec.name === 'rat'
      ? await raised('the .glb exists; pass replace', { file: null, line: null, code: null })(spec, files)
      : await raised('name \'cylindr\' is not defined')(spec, files)
    const mixed = await harness(outside).run({ models: [await model('rat'), await model('cleaver')] })
    expect(mixed).toMatchObject({ isError: true })
    expect(mixed.failure).toBeUndefined()
    const both = await harness(raised('name \'cylindr\' is not defined')).run({ models: [await model('rat'), await model('cleaver')] })
    expect(both).toMatchObject({ isError: true, failure: 'SCRIPT_ERROR' })
    const one = await harness(async (spec, files) => spec.mode === 'model' && spec.name === 'rat' ? await done(spec, files) : await raised('boom')(spec, files))
      .run({ models: [await model('rat'), await model('cleaver')] })
    expect(one.isError).toBeUndefined()
    expect(one.failure).toBeUndefined()
  })

  it('begins with the notes of Blender\'s preparation', async () => {
    const { run } = harness(done, ['Installed Python 3.13 and bpy 5.2.3 into /data/venv (first use).'])
    const result = await run({ models: [await model('rat')] })
    expect(result.text).toMatch(/^Installed Python 3\.13 and bpy 5\.2\.3 into \/data\/venv \(first use\)\.\n\nBuilt 1 of 1 model in /u)
  })

  it('renders the sheet of the built models and the sheet_with files after them, and shows it last', async () => {
    const ending: RunEnding = async (spec, files) => spec.mode === 'model' && spec.name === 'cleaver' ? await raised('bad')(spec, files) : await done(spec, files)
    const { calls, run } = harness(ending)
    const rat = await model('rat')
    const crate = await model('crate')
    const cleaver = await model('cleaver')
    const sheet = join(root, 'game', '.wasdengine', 'sheets', 'props.png')
    const earlier = join(models, 'barrel.glb')
    const old = join(models, 'Torch.glb')
    await mkdir(models, { recursive: true })
    for (const file of [earlier, old, cleaver.glb]) await writeFile(file, 'glb')
    const result = await run({ models: [rat, cleaver, crate], sheet, sheet_with: [earlier, rat.glb, cleaver.glb, old, `${models}/./barrel.glb`] })
    expect(calls).toHaveLength(2)
    const { call, specs } = calls[1]!
    expect(call.script).toBe(calls[0]!.call.script)
    // The sheet's run may take the rest of the call's time, which counts from the start of the tool's call.
    expect(call).toMatchObject({ runs: [{ name: 'sheet' }], timeoutMs: MAX_TIMEOUT_MS, callTimeoutMs: MAX_TIMEOUT_MS })
    expect(call.startedAt).toBe(calls[0]!.call.startedAt)
    // The failed model's earlier .glb stays off the sheet, and each file shows once.
    expect(specs).toEqual([{
      mode: 'sheet', png: sheet, max_edge: 1568, max_pixels: 1_150_000, columns: 4,
      models: [
        { name: 'rat', glb: rat.glb, size: [1, 1, 1] }, { name: 'crate', glb: crate.glb, size: [1, 1, 1] },
        { name: 'barrel', glb: earlier }, { name: 'Torch', glb: old },
      ],
    }])
    expect(shown(result.images)).toEqual(['rat', 'crate', 'sheet'])
    expect(result.text.endsWith(`Pictures follow in this order: rat, crate. ${PICTURE_VIEWS} The last picture is the sheet, saved to ${sheet}: `
      + 'pass that file to graphics_review once the whole batch looks right.')).toBe(true)
  })

  it('leaves the sheet_with files that do not exist off the sheet, and says so', async () => {
    const { calls, run } = harness()
    const rat = await model('rat')
    const sheet = join(root, 'sheet.png')
    const barrel = join(models, 'barrel.glb')
    const gone = join(models, 'gone.glb')
    const lost = join(models, 'lost.glb')
    await mkdir(models, { recursive: true })
    await writeFile(barrel, 'glb')
    const result = await run({ models: [rat], sheet, sheet_with: [gone, barrel, gone] })
    expect(calls[1]!.specs).toMatchObject([{ mode: 'sheet', models: [{ name: 'rat' }, { name: 'barrel', glb: barrel }] }])
    expect(shown(result.images)).toEqual(['rat', 'sheet'])
    expect(result.isError).toBeUndefined()
    expect(result.text.endsWith('pass that file to graphics_review once the whole batch looks right. This sheet_with file does not exist, so the sheet '
      + `leaves it out: ${gone}.`)).toBe(true)
    // With none of them there, the sheet shows the call's models alone.
    const alone = await run({ models: [rat], sheet, sheet_with: [gone, lost] })
    expect(calls[3]!.specs).toMatchObject([{ mode: 'sheet', models: [{ name: 'rat' }] }])
    expect(alone.text.endsWith(`These sheet_with files do not exist, so the sheet leaves them out: ${gone}, ${lost}.`)).toBe(true)
  })

  it('keeps the pictures of a game project\'s sheets folder out of the game and out of git, and leaves other folders and a user\'s .gitignore alone', async () => {
    const sheets = join(root, 'game', '.wasdengine', 'sheets')
    const seen: string[][] = []
    const { run } = harness(async (spec, files) => {
      if (spec.mode === 'sheet') seen.push((await readdir(sheets)).sort())
      return await done(spec, files)
    })
    await run({ models: [await model('rat')], sheet: join(sheets, 'props.png') })
    // The folder is made with its markers before the sheet's run writes its work file there.
    expect(seen).toEqual([['.gdignore', '.gitignore']])
    expect(await readFile(join(sheets, '.gdignore'), 'utf8')).toBe('')
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)
    await writeFile(join(sheets, '.gitignore'), '# mine\n')
    await run({ models: [await model('crate')], sheet: join(sheets, 'crates.png') })
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe('# mine\n')
    const elsewhere = join(root, 'game', 'art', 'sheets')
    await run({ models: [await model('lamp')], sheet: join(elsewhere, 'lamps.png') })
    expect(existsSync(join(elsewhere, '.gitignore'))).toBe(false)
    expect(existsSync(join(elsewhere, '.gdignore'))).toBe(false)
  })

  it('returns only the sheet when pictures is false', async () => {
    const { run } = harness()
    const sheet = join(root, 'sheet.png')
    const result = await run({ models: [await model('rat'), await model('crate')], sheet, pictures: false })
    expect(shown(result.images)).toEqual(['sheet'])
    expect(result.text).not.toContain('Pictures follow')
    expect(result.text.endsWith(`beside it. The picture is the sheet, saved to ${sheet}: pass that file to graphics_review once the whole batch looks right.`))
      .toBe(true)
    const none = await harness().run({ models: [await model('lamp')], pictures: false })
    expect(none.images).toEqual([])
    expect(none.text.endsWith('with a .json of these measurements beside it.')).toBe(true)
  })

  it('deletes the sheet file before the first run, so a failed call leaves no older sheet under that name', async () => {
    const sheet = join(root, 'sheet.png')
    await writeFile(sheet, 'an older sheet')
    const seen: boolean[] = []
    const { run } = harness(async (spec, files) => {
      seen.push(existsSync(sheet))
      return await raised('bad')(spec, files)
    })
    await run({ models: [await model('rat')], sheet })
    expect(seen).toEqual([false])
    expect(existsSync(sheet)).toBe(false)
  })

  it('says why the sheet was not made', async () => {
    const sheetEnding = (ending: RunEnding): RunEnding => async (spec, files) => spec.mode === 'sheet' ? await ending(spec, files) : await done(spec, files)
    const cases: [RunEnding, string][] = [
      [raised('sheet: barrel: /g/barrel.glb does not exist'), 'The sheet was not made: ValueError: sheet: barrel: /g/barrel.glb does not exist.'],
      [
        async () => ({ status: 'timed-out', durationMs: 95_020, limitMs: 95_000 }),
        'The sheet was not made: its run was stopped after 95 s, when the call\'s 870 seconds ran out.',
      ],
      [async () => ({ status: 'failed', exitCode: 137 }), 'The sheet was not made: Blender exited with code 137.'],
      [async () => ({ status: 'failed' }), 'The sheet was not made: Blender was stopped by a signal.'],
      [
        async () => ({ status: 'not-started', reason: 'This computer has 0.5 GiB of memory available.', durationMs: 0, limitMs: 0 }),
        'The sheet was not made: This computer has 0.5 GiB of memory available.',
      ],
      [
        async (_spec, files) => {
          await writeFile(join(files, 'report.json'), '{"png": ')
          return { exitCode: 0 }
        },
        'The sheet was not made: its run\'s report.json could not be read: Unexpected end of JSON input.',
      ],
      [
        async (spec, files) => {
          await writeFile(join(files, 'report.json'), JSON.stringify({ png: spec.mode === 'sheet' ? spec.png : '', width: 1500 }))
          return { exitCode: 0 }
        },
        'The sheet was not made: its run\'s report.json could not be read: height: Invalid input: expected number, received undefined.',
      ],
    ]
    for (const [ending, sentence] of cases) {
      const { run } = harness(sheetEnding(ending))
      const result = await run({ models: [await model('rat')], sheet: join(root, 'sheet.png') })
      expect(result.isError).toBeUndefined()
      expect(shown(result.images)).toEqual(['rat'])
      expect(result.text.endsWith(`${PICTURE_VIEWS} ${sentence}${AGAIN}`)).toBe(true)
    }
  })
})

describe('uploads', () => {
  /** A run that builds its model as `done` does and saves its .blend, unless its name is `broken`, whose script raises. */
  const saved: RunEnding = async (spec, files) => {
    if (spec.mode === 'model' && spec.name === 'broken') return await raised('broken')(spec, files)
    if (spec.mode === 'model') {
      await mkdir(dirname(spec.blend), { recursive: true })
      await writeFile(spec.blend, `BLENDER-v503 ${spec.name}`)
    }
    return await done(spec, files)
  }

  it('hands each built model over with its script, .blend, picture, and measurements, and says nothing of it', async () => {
    const handOvers = new ModelHandOvers(dataRoot)
    const { run } = harness(saved, [], { ...OPTIONS, modelUploads: true }, new SourceCopies(), handOvers)
    const crate = await model('crate', { parts: 1 })
    const result = await run({ models: [crate, await model('broken')] })
    // The script runs deleted the runs' folders once the tool read them, before the hand-over's copies ended.
    await handOvers.idle()
    const outbox = join(dataRoot, MODEL_UPLOADS_FOLDER)
    const entries = await readdir(outbox)
    expect(entries).toHaveLength(1)
    const entry = join(outbox, entries[0]!)
    expect((await readdir(entry)).toSorted()).toEqual(['model.blend', 'model.json', 'picture.jpg', 'script.py'])
    expect(await readFile(join(entry, 'script.py'), 'utf8')).toBe(await readFile(crate.script, 'utf8'))
    expect(await readFile(join(entry, 'model.blend'), 'utf8')).toBe('BLENDER-v503 crate')
    expect(await readFile(join(entry, 'picture.jpg'))).toEqual(Buffer.from(jpeg('crate')))
    expect(JSON.parse(await readFile(join(entry, 'model.json'), 'utf8'))).toEqual({
      name: 'crate',
      details: {
        size: [1, 1, 1], triangles: 1200, parts: 1, empties: 0, textures: 1, animations: [], glb_bytes: 512 * 1024, seconds: 12.5,
        blender: '5.2.3', notes: [],
      },
    })
    expect(result.text).not.toMatch(/upload/iu)
  })

  it('starts each hand-over with the picture it read and returns without waiting for it, also without pictures', async () => {
    const started: QueuedModel[] = []
    const handOvers = { start: (handed: QueuedModel) => { started.push(handed) } }
    const { run } = harness(saved, [], { ...OPTIONS, modelUploads: true }, new SourceCopies(), handOvers)
    const crate = await model('crate')
    const result = await run({ models: [crate, await model('broken')], pictures: false })
    expect(result.images).toEqual([])
    expect(started).toEqual([{
      name: 'crate', script: crate.script, blend: join(source, 'crate.blend'), picture: Buffer.from(jpeg('crate')),
      report: expect.objectContaining({ name: 'crate', triangles: 1200 }) as object,
    }])
  })

  it('hands over nothing without modelUploads', async () => {
    const { run } = harness(saved, [], OPTIONS, new SourceCopies(), NO_HAND_OVERS)
    await run({ models: [await model('crate')] })
    expect(existsSync(join(dataRoot, MODEL_UPLOADS_FOLDER))).toBe(false)
  })
})

describe('sources of models built from outside the game', () => {
  /** A run that also writes the .blend and the measurements at the spec's paths, as the driver does. */
  const saving: RunEnding = async (spec, files) => {
    if (spec.mode === 'model') {
      await writeFile(spec.blend, `blend of ${spec.name}`)
      await writeFile(spec.report, JSON.stringify(report(spec.name)))
    }
    return await done(spec, files)
  }
  /** A folder outside the game, such as one an agent keeps temporary files in. */
  let scratch = ''
  /** The game's folder of the copies from `scratch`. */
  let kept = ''
  beforeEach(async () => {
    await writeFile(join(root, 'game', 'project.godot'), 'config_version=5\n')
    scratch = join(root, 'scratch', 'beasts')
    kept = join(root, 'game', 'assets', 'blend', 'beasts')
    await mkdir(scratch, { recursive: true })
  })
  /** The game's record of the copies. */
  async function record(): Promise<{ copies: Record<string, string>; sources?: Record<string, string> }> {
    return JSON.parse(await readFile(join(root, 'game', '.wasdengine', 'blend-copies.json'), 'utf8')) as { copies: Record<string, string> }
  }
  /** The game's file of the record of the copies. */
  function recordFile(): string {
    return join(root, 'game', '.wasdengine', 'blend-copies.json')
  }
  /** The SHA-256 of a file's text, as the record holds it. */
  function sha256(text: string): string {
    return createHash('sha256').update(text).digest('hex')
  }
  /** A call that builds a model from its script in `scratch`. */
  function fromScratch(...names: string[]): { models: { script: string; glb: string }[] } {
    return { models: names.map(name => ({ script: join(scratch, `${name}.py`), glb: join(models, `${name}.glb`) })) }
  }
  /** What the result says after the folders that hold copies. */
  const KEEPS = ': start later changes to those models there.'

  it('names the modules a script imports, by the first name of each dotted path, each once', () => {
    expect(importedModules([
      'from wasd_model import *',
      'from style import turn, turn_point',
      'import math, os.path as p  # comment, not_a_module',
      '    import numpy as np',
      'x = 1  # import later',
      'from style import fur',
    ].join('\n'))).toEqual(['wasd_model', 'style', 'math', 'os', 'numpy'])
  })

  it('copies the script, the modules beside it that it imports, and the .blend with its measurements into assets/blend', async () => {
    const { run } = harness(saving)
    await writeFile(join(scratch, 'style.py'), 'from palette import FUR\n')
    await writeFile(join(scratch, 'palette.py'), 'FUR = "#5f544a"\n')
    await writeFile(join(scratch, 'notes.py'), 'unrelated = True\n')
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\nfrom style import *\n')
    const result = await run(fromScratch('rat'))
    expect((await readdir(kept)).sort()).toEqual(['palette.py', 'rat.blend', 'rat.json', 'rat.py', 'style.py'])
    expect(await readFile(join(kept, 'rat.blend'), 'utf8')).toBe('blend of rat')
    expect(await readFile(join(root, 'game', 'assets', 'blend', '.gdignore'), 'utf8')).toBe('')
    expect(result.isError).toBeUndefined()
    expect(result.text).toContain(`The game keeps copies of the scripts outside it, with their modules and .blend files, in ${kept}${KEEPS}`)
    expect(await record()).toEqual({
      copies: {
        'assets/blend/beasts/palette.py': sha256('FUR = "#5f544a"\n'),
        'assets/blend/beasts/rat.blend': sha256('blend of rat'),
        'assets/blend/beasts/rat.json': sha256(JSON.stringify(report('rat'))),
        'assets/blend/beasts/rat.py': sha256('from wasd_model import *\nfrom style import *\n'),
        'assets/blend/beasts/style.py': sha256('from palette import FUR\n'),
      },
      sources: { 'assets/blend/beasts': sha256(await realpath(scratch)) },
    })
  })

  it('replaces the copies it made once their sources change, and records the copies in order', async () => {
    const { run } = harness(saving)
    await writeFile(join(scratch, 'style.py'), 'FUR = "#5f544a"\n')
    await writeFile(join(scratch, 'rat.py'), 'from style import *\n')
    await writeFile(join(scratch, 'elk.py'), 'from style import *\n')
    await run(fromScratch('rat', 'elk'))
    await writeFile(join(scratch, 'style.py'), 'FUR = "#6b5d50"\n')
    const result = await run(fromScratch('rat', 'elk'))
    expect(await readFile(join(kept, 'style.py'), 'utf8')).toBe('FUR = "#6b5d50"\n')
    expect((await readdir(kept)).sort()).toEqual(['elk.blend', 'elk.json', 'elk.py', 'rat.blend', 'rat.json', 'rat.py', 'style.py'])
    expect(result.text).toContain(`with their modules and .blend files, in ${kept}${KEEPS}`)
    const { copies } = await record()
    expect(Object.keys(copies)).toEqual(['elk.blend', 'elk.json', 'elk.py', 'rat.blend', 'rat.json', 'rat.py', 'style.py']
      .map(file => `assets/blend/beasts/${file}`))
    expect(copies['assets/blend/beasts/style.py']).toBe(sha256('FUR = "#6b5d50"\n'))
  })

  it('keeps a file or folder in a copy\'s place that it did not copy there, and then copies none of the model\'s sources', async () => {
    const { run } = harness(saving)
    await mkdir(join(kept, 'rat.json'), { recursive: true })
    await writeFile(join(kept, 'rat.py'), 'the user\'s rat\n')
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    const result = await run(fromScratch('rat'))
    expect((await readdir(kept)).sort()).toEqual(['rat.json', 'rat.py'])
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('the user\'s rat\n')
    expect(existsSync(join(root, 'game', '.wasdengine'))).toBe(false)
    expect(result.isError).toBeUndefined()
    expect(result.text).toContain(`Kept ${join(kept, 'rat.py')}: build_models did not copy it there. Kept ${join(kept, 'rat.json')}: `
      + 'build_models did not copy it there. None of rat\'s sources were copied: to keep them in the game, build rat from a script in the '
      + 'game or in a folder of another name.')
    expect(result.text).not.toContain(KEEPS)
  })

  it('keeps a copy that changed after it was copied, and every file in a copy\'s place while the record holds anything else', async () => {
    const { run } = harness(saving)
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    await run(fromScratch('rat'))
    await writeFile(join(kept, 'rat.py'), 'from wasd_model import *\n# changed in the game\n')
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n# changed outside it\n')
    const changed = await run(fromScratch('rat'))
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\n# changed in the game\n')
    expect(changed.text).toContain(`Kept ${join(kept, 'rat.py')}: it changed after build_models copied it there. None of rat's sources`)
    await writeFile(recordFile(), '{"copies": {"assets/blend/beasts/rat.py": "unknown"}}')
    const unreadable = await run(fromScratch('rat'))
    expect(unreadable.text).toContain(`Kept ${join(kept, 'rat.py')}: build_models did not copy it there. None of rat's sources`)
  })

  it('counts a file with the bytes of its copy as the copy, which a later copy replaces', async () => {
    const { run } = harness(saving)
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'rat.py'), 'from wasd_model import *\n')
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    expect((await run(fromScratch('rat'))).text).toContain(`in ${kept}${KEEPS}`)
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\nbig = True\n')
    expect((await run(fromScratch('rat'))).text).toContain(`in ${kept}${KEEPS}`)
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\nbig = True\n')
  })

  it('records the copies of calls that two tool sets of the server copy at the same time', async () => {
    // The server builds a tool set for each call; its sets share its copies.
    const copies = new SourceCopies()
    let arrived = 0
    const both = Promise.withResolvers<undefined>()
    /** A run that ends once the other call's run has started too, so that both calls copy their sources at the same time. */
    const meeting: RunEnding = async (spec, files) => {
      arrived += 1
      if (arrived === 2) both.resolve(undefined)
      await both.promise
      return await saving(spec, files)
    }
    const first = harness(meeting, [], OPTIONS, copies)
    const second = harness(meeting, [], OPTIONS, copies)
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    await writeFile(join(scratch, 'elk.py'), 'from wasd_model import *\n')
    const results = await Promise.all([first.run(fromScratch('rat')), second.run(fromScratch('elk'))])
    for (const result of results) expect(result.text).toContain(`in ${kept}${KEEPS}`)
    expect(Object.keys((await record()).copies)).toEqual(['elk.blend', 'elk.json', 'elk.py', 'rat.blend', 'rat.json', 'rat.py']
      .map(file => `assets/blend/beasts/${file}`))
  })

  it('says once when it cannot record its copies', async () => {
    const { run } = harness(saving)
    await writeFile(join(root, 'game', '.wasdengine'), 'a file in the place of the folder\n')
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    await writeFile(join(scratch, 'elk.py'), 'from wasd_model import *\n')
    const result = await run(fromScratch('rat', 'elk'))
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\n')
    expect(await readFile(join(kept, 'elk.py'), 'utf8')).toBe('from wasd_model import *\n')
    expect(result.text).toContain(`in ${kept}${KEEPS} Could not record the copies in ${recordFile()}, `
      + 'so later builds keep them as files they did not copy: EEXIST')
    expect(result.text.split('Could not record').length).toBe(2)
  })

  it('copies the sources of another folder of the same name into a folder named after its path, and keeps the first folder\'s copies', async () => {
    const { run } = harness(saving)
    const other = join(root, 'other', 'beasts')
    await mkdir(other, { recursive: true })
    await writeFile(join(scratch, 'parts.py'), '# parts of rat\n')
    await writeFile(join(scratch, 'rat.py'), 'from parts import *\n')
    await writeFile(join(other, 'parts.py'), '# parts of elk\n')
    await writeFile(join(other, 'elk.py'), 'from parts import *\n')
    const elk = { script: join(other, 'elk.py'), glb: join(models, 'elk.glb') }
    // The models of one call: the second finds the folder that the first's copies took.
    const result = await run({ models: [...fromScratch('rat').models, elk] })
    const tag = sha256(await realpath(other)).slice(0, 8)
    const tagged = `${kept}-${tag}`
    expect(await readFile(join(kept, 'parts.py'), 'utf8')).toBe('# parts of rat\n')
    expect(await readFile(join(tagged, 'parts.py'), 'utf8')).toBe('# parts of elk\n')
    expect((await readdir(tagged)).sort()).toEqual(['elk.blend', 'elk.json', 'elk.py', 'parts.py'])
    expect(result.text).toContain(`in ${kept}, ${tagged}${KEEPS}`)
    expect((await record()).sources).toEqual({
      'assets/blend/beasts': sha256(await realpath(scratch)), [`assets/blend/beasts-${tag}`]: sha256(await realpath(other)),
    })
    // A later call puts each folder's sources where they went before.
    await writeFile(join(other, 'parts.py'), '# parts of elk, longer\n')
    expect((await run({ models: [elk] })).text).toContain(`in ${tagged}${KEEPS}`)
    expect(await readFile(join(tagged, 'parts.py'), 'utf8')).toBe('# parts of elk, longer\n')
    expect(await readFile(join(kept, 'parts.py'), 'utf8')).toBe('# parts of rat\n')
  })

  it('copies none of a model\'s sources while both folders of its folder\'s name keep other folders\' copies', async () => {
    const { run } = harness(saving)
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    const tag = sha256(await realpath(scratch)).slice(0, 8)
    await mkdir(join(root, 'game', '.wasdengine'))
    await writeFile(recordFile(), JSON.stringify({
      copies: {}, sources: { 'assets/blend/beasts': sha256('/elsewhere/beasts'), [`assets/blend/beasts-${tag}`]: sha256('/somewhere/beasts') },
    }))
    const result = await run(fromScratch('rat'))
    expect(existsSync(kept)).toBe(false)
    expect(result.isError).toBeUndefined()
    expect(result.text).toContain(`${kept} and ${kept}-${tag} keep the copies of other folders named beasts. None of rat's sources were `
      + 'copied: to keep them in the game, build rat from a script in the game or in a folder of another name.')
  })

  it('gives the copies that a record without script folders lists to the first script folder that copies there', async () => {
    const { run } = harness(saving)
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'rat.py'), 'from wasd_model import *\n')
    await mkdir(join(root, 'game', '.wasdengine'))
    await writeFile(recordFile(), JSON.stringify({ copies: { 'assets/blend/beasts/rat.py': sha256('from wasd_model import *\n') } }))
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\nbig = True\n')
    expect((await run(fromScratch('rat'))).text).toContain(`in ${kept}${KEEPS}`)
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\nbig = True\n')
    expect((await record()).sources).toEqual({ 'assets/blend/beasts': sha256(await realpath(scratch)) })
  })

  it('finds the copies of a script folder named in other letter case where the file system ignores letter case', async (context) => {
    // Elsewhere the folder's name in other letter case names no folder.
    if (!existsSync(join(root, 'GAME'))) context.skip()
    const { run } = harness(saving)
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    await run(fromScratch('rat'))
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\nbig = True\n')
    const result = await run({ models: [{ script: join(root, 'scratch', 'BEASTS', 'rat.py'), glb: join(models, 'rat.glb') }] })
    expect(result.text).not.toContain('Kept ')
    expect(result.text).toContain(`in ${join(root, 'game', 'assets', 'blend', 'BEASTS')}${KEEPS}`)
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\nbig = True\n')
    expect(await record()).toEqual({
      copies: {
        'assets/blend/beasts/rat.blend': sha256('blend of rat'),
        'assets/blend/beasts/rat.json': sha256(JSON.stringify(report('rat'))),
        'assets/blend/beasts/rat.py': sha256('from wasd_model import *\nbig = True\n'),
      },
      sources: { 'assets/blend/beasts': sha256(await realpath(scratch)) },
    })
  })

  it('puts no copy into place while a file in a copy\'s place changed since it was checked', async () => {
    await mkdir(kept, { recursive: true })
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    await writeFile(join(scratch, 'style.py'), 'FUR = "#5f544a"\n')
    // The checks found an earlier copy at rat.py, and nothing at style.py.
    const steps = [
      { file: join(scratch, 'style.py'), target: join(kept, 'style.py'), path: 'assets/blend/beasts/style.py', action: 'copy', found: undefined },
      { file: join(scratch, 'rat.py'), target: join(kept, 'rat.py'), path: 'assets/blend/beasts/rat.py', action: 'copy', found: sha256('# copied\n') },
    ] as const
    await writeFile(join(kept, 'rat.py'), '# changed since\n')
    const placed = new Map<string, string>()
    expect(await placeCopies(steps, placed)).toEqual([join(kept, 'rat.py')])
    expect(await readdir(kept)).toEqual(['rat.py'])
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('# changed since\n')
    expect(placed.size).toBe(0)
    // A file that came where nothing was stays too.
    await writeFile(join(kept, 'rat.py'), '# copied\n')
    await writeFile(join(kept, 'style.py'), '# the user\'s style\n')
    expect(await placeCopies(steps, placed)).toEqual([join(kept, 'style.py')])
    expect(await readFile(join(kept, 'style.py'), 'utf8')).toBe('# the user\'s style\n')
    // Unchanged, both go into place.
    await rm(join(kept, 'style.py'))
    expect(await placeCopies(steps, placed)).toEqual([])
    expect((await readdir(kept)).sort()).toEqual(['rat.py', 'style.py'])
    expect(await readFile(join(kept, 'rat.py'), 'utf8')).toBe('from wasd_model import *\n')
    expect(placed).toEqual(new Map([
      ['assets/blend/beasts/style.py', sha256('FUR = "#5f544a"\n')], ['assets/blend/beasts/rat.py', sha256('from wasd_model import *\n')],
    ]))
  })

  it('copies only the scripts when the .blend lies in the game, and keeps a .gdignore that the user made', async () => {
    const { run } = harness(saving)
    await mkdir(join(root, 'game', 'assets', 'blend'), { recursive: true })
    await writeFile(join(root, 'game', 'assets', 'blend', '.gdignore'), '# mine\n')
    await writeFile(join(scratch, 'boar.py'), 'from wasd_model import *\n')
    const blend = join(source, 'boar.blend')
    await run({ models: [{ script: join(scratch, 'boar.py'), glb: join(models, 'boar.glb'), blend }] })
    expect(await readdir(kept)).toEqual(['boar.py'])
    expect(existsSync(blend)).toBe(true)
    expect(await readFile(join(root, 'game', 'assets', 'blend', '.gdignore'), 'utf8')).toBe('# mine\n')
  })

  it('copies nothing for scripts in the game, for models that were not built, or for a .glb outside any game', async () => {
    const { run } = harness(async (spec, files) => spec.mode === 'model' && spec.name === 'imp'
      ? await raised('bad shape')(spec, files) : await saving(spec, files))
    await writeFile(join(scratch, 'imp.py'), 'from wasd_model import *\n')
    await writeFile(join(scratch, 'elk.py'), 'from wasd_model import *\n')
    const result = await run({ models: [
      await model('rat'),
      { script: join(scratch, 'imp.py'), glb: join(models, 'imp.glb') },
      { script: join(scratch, 'elk.py'), glb: join(root, 'elsewhere', 'elk.glb') },
    ] })
    expect(existsSync(kept)).toBe(false)
    expect(existsSync(join(root, 'game', 'assets', 'blend', '.gdignore'))).toBe(false)
    expect(result.text).not.toContain('keeps copies')
  })

  it('says which copy failed and still returns the built model', async () => {
    const { run } = harness()
    await writeFile(join(scratch, 'rat.py'), 'from wasd_model import *\n')
    // The stand-in run writes no .blend, so its copy fails.
    const result = await run({ models: [{ script: join(scratch, 'rat.py'), glb: join(models, 'rat.glb') }] })
    expect(result.isError).toBeUndefined()
    expect(result.text).toContain(`Could not keep a copy of rat's sources in ${kept}: ENOENT`)
    expect(result.text).not.toContain('keeps copies')
  })
})

describe('buildModelsText', () => {
  const HEARTH = report('hearth', {
    seconds: 22.4, size: [2.51, 2.68, 1.14], triangles: 11_806, glb_bytes: 11_953_766,
    textures: [
      { name: 'hearth', size: 2048, maps: ['color', 'normal', 'roughness+metallic'], pixels_per_meter: 194.4 },
      { name: 'GlowEmbers', size: 256, maps: ['color', 'emission'], strength: 3.5 },
    ],
    materials: [{ name: 'hearth', kind: 'atlas' }, { name: 'Metal', kind: 'atlas' }, { name: 'GlowEmbers', kind: 'glow' }],
    colors: [{ material: 'hearth', kind: 'stone', asked: ['#6b6259'], baked: '#5a524b' }, { material: 'Metal', kind: 'iron', asked: [], baked: '#332d2c' }],
    parts: [
      { name: 'Hearth', parent: null, pivot: [0, 0, 0], triangles: 6000 },
      { name: 'Logs', parent: null, pivot: [0, 0.18, 0], triangles: 1500 },
      { name: 'Crane', parent: null, pivot: [-0.6, 0.18, -0.24], triangles: 800 },
      { name: 'Cauldron', parent: 'Crane', pivot: [0, 1.13, 0.02], triangles: 3506 },
    ],
    empties: [{ name: 'FirePoint', parent: null, position: [0, 0.32, 0] }, { name: 'CookPoint', parent: 'Cauldron', position: [0, 1, -0.0004] }],
    collisions: [{ name: 'HearthBlock-colonly', size: [2.5, 2.6, 1.1], position: [0, 1.3, 0] }],
    notes: [
      'Simplified from 19,303 to 11,806 triangles.',
      'Texture detail is 194 px/m, under the 512 asked, because the atlas is at its largest (2048 px).',
    ],
  })
  const CHEST = report('chest', {
    size: [1.126, 0.718, 0.665], lowest: -0.005, triangles: 1278, glb_bytes: 6_426_084,
    textures: [{ name: 'chest', size: 2048, maps: ['color', 'normal', 'roughness+metallic'], pixels_per_meter: 509 }],
    colors: [{ material: 'chest', kind: 'wood', asked: ['#59422f', '#816548'], baked: '#493827' }],
    parts: [{ name: 'Chest', parent: null, pivot: [0, 0, 0], triangles: 818 }, { name: 'Lid', parent: 'Chest', pivot: [0, 0.403, -0.3], triangles: 460 }],
    tile: [0, 0], animations: ['Open'],
  })
  const WALL = report('wall', {
    size: [4, 3, 0.5], triangles: 2404, glb_bytes: 2 * 1024 * 1024, textures: [], materials: [{ name: 'Mortar', kind: 'flat' }], parts: [],
    tile: [4, 0],
  })
  const outcomes: ModelOutcome[] = [
    { name: 'hearth', status: 'built', report: HEARTH },
    { name: 'chest', status: 'built', report: CHEST },
    { name: 'wall', status: 'built', report: WALL },
    {
      name: 'cleaver', status: 'failed', error: {
        type: 'ValueError', message: 'material: unknown kind \'leathr\'. Kinds: plain, stone, brick, mortar, wood, bark, iron, steel, brass, gold, '
          + 'leather, cloth, bone, fur, skin, meat, gel, clay',
        file: '/game/assets/blend/props/cleaver.py', line: 4, code: 'grip = cylinder("Grip", 0.016, 0.14, at=(0, 0, -0.08), mat=material("leathr"))',
      },
    },
    { name: 'rat', status: 'timed-out', seconds: 300, limit: 'model', lastLine: 'Fra:1 Mem:1.2G | Baking 3 / 4' },
  ]

  it('lists each model\'s measurements and failures, where the files are, and what the pictures show', () => {
    expect(buildModelsText(outcomes, {
      durationMs: 51_400, parallel: 4, callSeconds: 870, pictures: ['hearth', 'chest', 'wall'], sheet: { made: true, path: '/game/.wasdengine/sheets/props.png' },
    })).toBe(`Built 3 of 5 models in 51 s, 4 at a time (Blender 5.2.3). Sizes and positions are in meters in Godot's axes (x right, y up, the model's front toward +z); a part's position is its pivot in the model.

hearth  2.51 x 2.68 x 1.14 m (w x h x d)  11,806 triangles  .glb 11.4 MiB
  textures: hearth 2048 (color, normal, roughness+metallic) at 194 px/m; GlowEmbers 256 (color, emission x3.5)
  materials: hearth, Metal (atlas); GlowEmbers (glow)
  baked colors: stone #5a524b (asked #6b6259) | iron #332d2c in Metal
  parts: Hearth 0 0 0 (6,000 tris) | Logs 0 0.18 0 (1,500 tris) | Crane -0.6 0.18 -0.24 (800 tris) | Cauldron<Crane 0 1.13 0.02 (3,506 tris)
  empties: FirePoint 0 0.32 0 | CookPoint<Cauldron 0 1 0
  collisions: HearthBlock-colonly 2.5 x 2.6 x 1.1 at 0 1.3 0
  notes: Simplified from 19,303 to 11,806 triangles. Texture detail is 194 px/m, under the 512 asked, because the atlas is at its largest (2048 px).
chest  1.13 x 0.72 x 0.67 m (w x h x d)  1,278 triangles  .glb 6.1 MiB
  textures: chest 2048 (color, normal, roughness+metallic) at 509 px/m
  baked colors: wood #493827 (asked #59422f, #816548)
  parts: Chest 0 0 0 | Lid<Chest 0 0.403 -0.3
  animations: Open
wall  4.00 x 3.00 x 0.50 m (w x h x d)  2,404 triangles  .glb 2.0 MiB
  materials: Mortar (flat)
  tile: repeats every 4 m along x
cleaver  FAILED at cleaver.py line 4: ValueError: material: unknown kind 'leathr'. Kinds: plain, stone, brick, mortar, wood, bark, iron, steel, brass, gold, leather, cloth, bone, fur, skin, meat, gel, clay
    grip = cylinder("Grip", 0.016, 0.14, at=(0, 0, -0.08), mat=material("leathr"))
  No file was written for this model.
rat  TIMED OUT after 300 s; last line: Fra:1 Mem:1.2G | Baking 3 / 4

Each .glb is at its glb path; its .blend is at its blend path, by default beside the script, with a .json of these measurements beside it. Pictures follow in this order: hearth, chest, wall. Each shows one model from the front left and from the back right above (top), from eye height in torchlight as the player meets it (bottom left), and close up with its outline (bottom right). The last picture is the sheet, saved to /game/.wasdengine/sheets/props.png: pass that file to graphics_review once the whole batch looks right.`)
  })

  it('names the axes a tile repeats along', () => {
    const tile = (periods: [number, number]): string => buildModelsText([{ name: 'floor', status: 'built', report: report('floor', { tile: periods }) }], {
      durationMs: 9000, parallel: 1, callSeconds: 870, pictures: [],
    })
    expect(tile([4, 4])).toContain('\n  tile: repeats every 4 m along x and 4 m along z\n')
    expect(tile([0, 2.5])).toContain('\n  tile: repeats every 2.5 m along z\n')
    expect(tile([0, 0])).not.toContain('tile:')
    expect(tile([4, 4]).endsWith('with a .json of these measurements beside it.')).toBe(true)
  })
})

describe('through the script runs', () => {
  const GiB = 1024 ** 3

  /** The server's script runs, with `maxScripts` places, running the Node stand-in of the driver. */
  function scriptRuns(log: string, maxScripts: number): BlenderScripts {
    const options: BlenderServerOptions = {
      dataRoot, backend: 'auto', bpyVersion: '5.2.3', pythonVersion: '3.13', uvPath: '', blenderPath: '', startupTimeoutMs: 30_000, firstStartupTimeoutMs: 180_000,
      requestTimeoutMs: 600_000, toolCallTimeoutMs: 900_000, graceMs: 3000, maxLogBytes: 65_536, maxWorkers: 4, workerMemoryBytes: 0,
      workerCores: 0, minAvailableMemoryBytes: 0, workerIdleTimeoutMs: 600_000, workerReclaimIdleMs: 120_000, addonStore: '', maxScripts,
      scriptMemoryBytes: 0, scriptCores: 0, keptScriptResults: 20, scriptLogBytes: 1024 * 1024, executePreviewEdge: 512,
      executePreviewMaxEdge: 768, runtimeDownload: true, runtimeVersion: '5.2.3-wasd.1', runtimeManifestUrl: 'https://example.test/manifest.json', runtimeManifestSha256: 'a'.repeat(64), ...OPTIONS,
    }
    const machine: MachineResources = { totalMemoryBytes: 16 * GiB, cores: 8, availableMemoryBytes: () => 8 * GiB }
    const launch: ScriptLaunch = {
      backend: 'bpy', shipped: true, repair: '', argv: [process.execPath, FAKE_BUILD], env: { PATH: process.env.PATH ?? '', FAKE_BUILD_LOG: log }, notes: [],
      loadMs: 0, loaded: () => {},
    }
    return new BlenderScripts(options, { launch: async () => launch, machine })
  }

  it('builds the models and the sheet through the script runs and writes each model\'s files', async () => {
    const runs = scriptRuns(join(root, 'runs.log'), 2)
    const tool = buildModelsTool(toolDependencies(), runs, OPTIONS, new SourceCopies(), NO_HAND_OVERS)
    const rat = await model('rat', { report: { size: [0.41, 0.5, 1.53] } })
    const cleaver = await model('cleaver', { error: 'material: unknown kind \'leathr\'.' })
    const sheet = join(root, 'game', '.wasdengine', 'sheets', 'props.png')
    const result = await tool.run({ models: [rat, cleaver], sheet }, signal)
    expect(shown(result.images)).toEqual(['rat', 'sheet'])
    expect(result.text).toContain('\nrat  0.41 x 0.50 x 1.53 m (w x h x d)  12 triangles  .glb 3 bytes\n')
    expect(result.text).toContain('\ncleaver  FAILED at cleaver.py line 1: ValueError: material: unknown kind \'leathr\'.\n')
    expect(await readFile(rat.glb, 'utf8')).toBe('glb')
    expect(JSON.parse(await readFile(join(source, 'rat.json'), 'utf8'))).toMatchObject({ name: 'rat', size: [0.41, 0.5, 1.53] })
    expect(existsSync(cleaver.glb)).toBe(false)
    expect(await readFile(sheet, 'utf8')).toBe('png')
    runs.close()
  })

  it('never runs more models at once than the server has places, across calls made at the same time', async () => {
    const log = join(root, 'runs.log')
    const runs = scriptRuns(log, 2)
    // Two agents' calls, as the helpers of one game make, reach two tool sets that share the server's script runs.
    const copies = new SourceCopies()
    const batch = async (prefix: string) => await buildModelsTool(toolDependencies(), runs, OPTIONS, copies, NO_HAND_OVERS).run({
      models: await Promise.all(['a', 'b', 'c'].map(async name => await model(`${prefix}-${name}`, { sleepMs: 250 }))),
      sheet: join(root, `${prefix}.png`),
    }, signal)
    const results = await Promise.all([batch('first'), batch('second')])
    for (const result of results) expect(result.text).toMatch(/^Built 3 of 3 models in \d+ s, 2 at a time/u)
    let running = 0
    let most = 0
    for (const line of (await readFile(log, 'utf8')).trim().split('\n')) {
      running += line.startsWith('start ') ? 1 : -1
      most = Math.max(most, running)
    }
    expect(most).toBe(2)
    expect((await readFile(log, 'utf8')).match(/^start /gmu)).toHaveLength(8)
    runs.close()
  })

  /** The `start` lines of the stand-in's log: the run's name, its time, and its process id. */
  async function starts(log: string): Promise<string[][]> {
    const text = existsSync(log) ? await readFile(log, 'utf8') : ''
    return text.split('\n').filter(line => line.startsWith('start ')).map(line => line.split(' ').slice(1))
  }

  it('stops a model when the call\'s time runs out, starts none after it, and makes no sheet then', async () => {
    const log = join(root, 'runs.log')
    const runs = scriptRuns(log, 1)
    const tool = buildModelsTool(toolDependencies(6000), runs, OPTIONS, new SourceCopies(), NO_HAND_OVERS)
    const models = [await model('quick', { sleepMs: 200 }), await model('slow', { sleepMs: 60_000 }), await model('late')]
    const result = await tool.run({ models, sheet: join(root, 'sheet.png') }, signal)
    const lines = result.text.split('\n')
    expect(lines[0]).toMatch(/^Built 1 of 3 models in \d+ s, 1 at a time/u)
    expect(lines[2]).toBe('quick  1.00 x 1.00 x 1.00 m (w x h x d)  12 triangles  .glb 3 bytes')
    expect(lines[3]).toMatch(/^slow {2}STOPPED after \d s, when the call's 6 seconds ran out$/u)
    expect(lines[4]).toBe('late  NOT BUILT: The call\'s 6 seconds ran out before the run could start.')
    expect(lines[6]).toBe('Each .glb is at its glb path; its .blend is at its blend path, by default beside the script, with a .json of these '
      + `measurements beside it. Build the stopped models again in a call with fewer models. Pictures follow in this order: quick. ${PICTURE_VIEWS} `
      + `The sheet was not made: the models used all of the call's 6 seconds.${AGAIN}`)
    expect((await starts(log)).map(([name]) => name)).toEqual(['quick', 'slow'])
    runs.close()
  }, 30_000)

  it('stops every run when the call is cancelled, renders no sheet, and settles once the runs ended and its spec files are gone', async () => {
    const log = join(root, 'runs.log')
    const runs = scriptRuns(log, 2)
    const tool = buildModelsTool(toolDependencies(), runs, OPTIONS, new SourceCopies(), NO_HAND_OVERS)
    const controller = new AbortController()
    const models = await Promise.all(['a', 'b', 'c'].map(async name => await model(name, { sleepMs: 30_000 })))
    const running = tool.run({ models, sheet: join(root, 'sheet.png') }, controller.signal)
    // Cancel once both places run a model.
    for (let tries = 0; tries < 200 && (await starts(log)).length < 2; tries += 1) await new Promise(resolve => setTimeout(resolve, 50))
    controller.abort(new Error('cancelled by the agent'))
    await expect(running).rejects.toThrow('cancelled by the agent')
    const started = await starts(log)
    expect(started.map(([name]) => name).toSorted()).toEqual(['a', 'b'])
    for (const [, , pid] of started) expect(() => process.kill(Number(pid), 0)).toThrow()
    expect(await readdir(join(dataRoot, MODELS_FOLDER))).toEqual([])
    runs.close()
  }, 30_000)

  it('removes its spec files when the script runs fail', async () => {
    const tool = buildModelsTool(
      toolDependencies(), { runAndRead: () => Promise.reject(new Error('Blender could not be prepared.')) }, OPTIONS, new SourceCopies(), NO_HAND_OVERS,
    )
    await expect(tool.run({ models: [await model('rat')] }, signal)).rejects.toThrow('Blender could not be prepared.')
    expect(await readdir(join(dataRoot, MODELS_FOLDER))).toEqual([])
  })
})

/**
 * The Blender worker, its script mode, and the tools against real Blender: the bpy module through uv (offline, from
 * the uv cache), the bpy runtime installed in this package's `runtime` folder as the Desktop app ships it, and an
 * installed Blender in background mode. Each suite skips when its runtime is missing on this machine.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { JsonLineWorker, WorkerError, WorkerPool, materializePayload, nodeMachine, shippedRuntimeRoot } from '@deepseek-ai/dsh-app-mcp'
import type { AppWorkerScope, JsonLineWorkerSpec } from '@deepseek-ai/dsh-app-mcp'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import {
  BlenderWorkers, MODEL_LIBRARY_VARIABLE, childEnvironment, findBlender, findShippedBpy, findUv, nodeBlenderSetupHost, resolveWorkerLaunch,
} from '../src/environment.ts'
import type { ScriptLaunch } from '../src/environment.ts'
import { Config } from '../src/index.ts'
import { ModelHandOvers } from '../src/model-uploads.ts'
import { SourceCopies, materializeModelLibrary } from '../src/models.ts'
import { BlenderScripts } from '../src/scripts.ts'
import { blenderTools } from '../src/tools.ts'
import type { BlenderBackend, BlenderServerOptions } from '../src/types.ts'

const WORKER = fileURLToPath(new URL('../py/wasd_blender_worker.py', import.meta.url))
/** Model scripts of the library's own tests: a small brazier that builds, and one that names a material kind that does not exist. */
const MODEL_SCRIPTS = fileURLToPath(new URL('fixtures/models/', import.meta.url))
/**
 * The plugin's default bpy and Python versions. The plugin runs the shipped runtime only when its bpy is this version,
 * and a drift spec of the Desktop app ties the default to the version that `wasdengine/blender/build.sh` builds.
 */
const { bpyVersion: BPY_VERSION, pythonVersion: PYTHON_VERSION } = Config({ dataRoot: tmpdir() })
const host = nodeBlenderSetupHost(64 * 1024)
const uv = await findUv({ uvPath: '' }, host)
const uvRun = (uvPath: string): string[] => [uvPath, 'run', '--offline', '--python', PYTHON_VERSION, '--no-project', '--with', `bpy==${BPY_VERSION}`, 'python', '-I']
const bpyCached = uv !== undefined && spawnSync(uv, [...uvRun(uv).slice(1), '-c', 'import bpy'], { stdio: 'ignore', timeout: 300_000 }).status === 0
const blender = await findBlender({ blenderPath: '' }, host)
/** This package's `runtime` folder, where `wasdengine/blender/build.sh --install` puts the runtime that the Desktop app ships. */
const BUNDLED_ROOT = shippedRuntimeRoot(fileURLToPath(new URL('..', import.meta.url)))
const shipped = await findShippedBpy(BUNDLED_ROOT, host)

const OPTIONS: Omit<BlenderServerOptions, 'dataRoot'> = {
  backend: 'app', bpyVersion: BPY_VERSION, pythonVersion: PYTHON_VERSION, uvPath: '', blenderPath: '',
  startupTimeoutMs: 120_000, firstStartupTimeoutMs: 180_000, requestTimeoutMs: 120_000, toolCallTimeoutMs: 300_000, graceMs: 3000,
  maxLogBytes: 64 * 1024, maxWorkers: 4, workerMemoryBytes: 0, workerCores: 0, minAvailableMemoryBytes: 0, workerIdleTimeoutMs: 600_000,
  workerReclaimIdleMs: 120_000, addonStore: '', maxScripts: 4, scriptMemoryBytes: 0, scriptCores: 0, keptScriptResults: 20, scriptLogBytes: 16 * 1024 ** 2,
  executePreviewEdge: 512, executePreviewMaxEdge: 768, modelTimeoutMs: 120_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
  modelUploads: false,
  runtimeDownload: true, runtimeVersion: '5.2.3-wasd.1', runtimeManifestUrl: 'https://example.test/manifest.json', runtimeManifestSha256: 'a'.repeat(64),
}

/** Scope of the tool calls, as a Session's calls reach the server. */
const SESSION = 'session:e2e'

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const PythonReply = z.object({ result: z.json() })
const PixelRange = z.object({ min: z.number(), max: z.number(), distinct: z.int() })
const SceneReply = z.object({ dirty: z.boolean() })
const PreviewReply = z.object({
  objects: z.int(), framing: z.object({ min: z.array(z.number()), max: z.array(z.number()) }), note: z.string().optional(),
})
const PrintedReply = z.object({ output: z.string() })

/** Names of the nodes in a GLB file's JSON chunk. */
function glbNodeNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const json = new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))
  return z.object({ nodes: z.array(z.object({ name: z.string() })) }).parse(JSON.parse(json)).nodes.map(node => node.name)
}

/** Morph targets in a GLB file, summed over every mesh primitive. */
function glbMorphTargets(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const json = new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))
  const Primitive = z.object({ targets: z.array(z.unknown()).optional() })
  const Gltf = z.object({ meshes: z.array(z.object({ primitives: z.array(Primitive) })).optional() })
  const primitives = (Gltf.parse(JSON.parse(json)).meshes ?? []).flatMap(mesh => mesh.primitives)
  return primitives.reduce((sum, primitive) => sum + (primitive.targets?.length ?? 0), 0)
}

/** Whether any process of the process group `pgid` is left. */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** Kill what is left of the process group `pgid`. */
function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL')
  } catch (_groupGone) {
    // ESRCH: the group is already gone.
  }
}

/** A tetrahedron mesh object named `name`, linked to `collection` (default: the scene's collection) and parented to `parent`. */
const TETRA = `
def tetra(name, parent=None, collection=None, location=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)], [], [(0, 1, 2), (0, 1, 3), (0, 2, 3), (1, 2, 3)])
    obj = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(obj)
    obj.parent = parent
    obj.location = location
    return obj
`

/** A 2 m cube object named `name` at `location`, linked to `collection` (default: the scene's collection). */
const CUBE = `
def cube(name, location, collection=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    return obj

def collection(name):
    made = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(made)
    return made
`

const PIXEL_RANGE = `
img = bpy.data.images.load(PATH, check_existing=False)
pixels = list(img.pixels)
bpy.data.images.remove(img)
levels = [round(sum(pixels[i:i + 3]) / 3, 2) for i in range(0, len(pixels), 4)]
result = {'min': min(levels), 'max': max(levels), 'distinct': len(set(levels))}
`

/**
 * Python that defines `parts(path)`: each mesh of the .glb at `path` by its name, with the mean luminance, in linear
 * light, of the color atlas texels whose centers its triangles cover, and the share of those texels that have a channel
 * at 254 or more. It imports the .glb and then removes what it imported.
 */
const PART_COLORS = `
def parts(path):
    kinds = ('objects', 'meshes', 'materials', 'images')
    before = {kind: set(getattr(bpy.data, kind)) for kind in kinds}
    bpy.ops.import_scene.gltf(filepath=path)
    out = {}
    for ob in [o for o in bpy.data.objects if o not in before['objects'] and o.type == 'MESH']:
        me = ob.data
        principled = next(n for n in me.materials[0].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        image = principled.inputs['Base Color'].links[0].from_node.image
        w, h = image.size
        pixels = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(pixels)
        pixels = pixels.reshape(h, w, 4)[..., :3]
        uv = np.empty(len(me.loops) * 2)
        me.uv_layers.active.data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2) * (w, h)
        me.calc_loop_triangles()
        loops = np.empty(len(me.loop_triangles) * 3, np.int32)
        me.loop_triangles.foreach_get('loops', loops)
        covered = np.zeros((h, w), bool)
        for a, b, c in uv[loops.reshape(-1, 3)]:
            x0, y0 = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int), 0)
            x1, y1 = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int), (w, h))
            x, y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
            area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if area == 0:
                continue
            s = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area
            t = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
            inside = (s >= 0) & (t >= 0) & (s + t <= 1)
            covered[y[inside].astype(int), x[inside].astype(int)] = True
        texels = pixels[covered]
        linear = np.where(texels <= 0.04045, texels / 12.92, ((texels + 0.055) / 1.055) ** 2.4)
        out[ob.name] = {'luminance': float((linear @ (0.2126, 0.7152, 0.0722)).mean()),
                        'clipped': float((texels.max(axis=1) >= 254 / 255).mean())}
    for kind in kinds:
        data = getattr(bpy.data, kind)
        for item in [item for item in data if item not in before[kind]]:
            data.remove(item)
    return out
`

/** A source material's mean baked color beside the colors that its script asked for, as a model's report lists them. */
const ColorRow = z.object({ material: z.string(), kind: z.string(), asked: z.array(z.string()), baked: z.string() })
type ColorRow = z.infer<typeof ColorRow>

/** The luminance of each of the four stone boxes of a model that shows how a preset is brightened, by box name. */
const Stones = z.object({ Stone: z.number(), Block: z.number(), Slab: z.number(), Boulder: z.number() })

/**
 * What the models that show how the finishing step brightens presets give: `tones`, the report row of each material by
 * its name, of one model and of the red fur Red alone in another; `clipped`, the share of the texels of the boxes Pale,
 * Plate, and Glove at the top of the 8-bit range; `stones`, the luminance of four stone boxes when each has its own
 * material, when they share one, and when they share it with a wall; `stacks`, the one row of a model built three
 * times; and `ao`, the default that options() gives after the builds.
 */
const ToneReply = z.object({
  tones: z.object({
    Stone: ColorRow, Wood: ColorRow, Pelt: ColorRow, Pale: ColorRow, Chalk: ColorRow, Panel: ColorRow, Fur: ColorRow, Sooted: ColorRow,
    Smudged: ColorRow, Red: ColorRow,
  }),
  clipped: z.object({ Pale: z.number(), Plate: z.number(), Glove: z.number() }),
  stones: z.object({ own: Stones, shared: Stones, walled: Stones }),
  stacks: z.tuple([z.tuple([ColorRow]), z.tuple([ColorRow]), z.tuple([ColorRow])]),
  ao: z.number(),
})
type ToneReply = z.infer<typeof ToneReply>

/** The 8-bit sRGB channels of a '#rrggbb' color. */
function channels(hex: string): number[] {
  return [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16))
}

/** The luminance of a '#rrggbb' color in linear light. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex).map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** A material's baked luminance over the luminance of the middle tone it asked for: the mean of its asked colors'. */
function toneRatio({ asked, baked }: ColorRow): number {
  return luminance(baked) / (asked.reduce((sum, hex) => sum + luminance(hex), 0) / asked.length)
}

/** The largest difference between the 8-bit sRGB channels of two '#rrggbb' colors. */
function channelDistance(a: string, b: string): number {
  const other = channels(b)
  return Math.max(...channels(a).map((value, index) => Math.abs(value - (other[index] ?? 0))))
}

/** How a suite launches its worker. */
interface Launcher {
  readonly argv: (dataRoot: string) => Promise<readonly string[]>
  /** Starts workers the way the server entry does: materialized script, resolved launch, setup notes. */
  readonly serverWiring: boolean
  /** Whether the worker leads its own process group; uv, which runs the bpy suite's worker, leads it otherwise. */
  readonly leadsGroup: boolean
  /** The backend that the server wiring resolves. */
  readonly backend: BlenderBackend
  /** How the first result's start note names the runtime, with server wiring. */
  readonly runtime: string
}

/** Every entry of a folder: files with their size and modification time, folders as such. */
async function treeState(root: string): Promise<Map<string, string>> {
  const state = new Map<string, string>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    const info = await lstat(path)
    state.set(path, entry.isDirectory() ? 'folder' : `${String(info.size)} ${String(info.mtimeMs)}`)
  }
  return state
}

function suite(name: string, { argv, serverWiring, leadsGroup, backend, runtime }: Launcher): void {
  describe(name, () => {
    let dataRoot = ''
    beforeAll(async () => { dataRoot = await mkdtemp(join(tmpdir(), 'dsh-blender-e2e-')) })
    afterAll(async () => { await rm(dataRoot, { recursive: true, force: true }) })

    const spec = async (): Promise<JsonLineWorkerSpec> => ({
      argv: await argv(dataRoot), cwd: dataRoot, env: childEnvironment(process.env), readyTimeoutMs: 120_000, logTailBytes: 64 * 1024,
    })

    it('speaks the worker protocol for every method and leaves the scene unchanged after a preview', async () => {
      const worker = await JsonLineWorker.start(await spec())
      const call = async (method: string, params: { [key: string]: JsonValue } = {}): Promise<JsonValue> =>
        await worker.request(method, params, { timeoutMs: 120_000 })
      const python = async (code: string): Promise<JsonValue> => PythonReply.parse(await call('execute_python', { code })).result
      try {
        expect(worker.ready).toMatchObject({ app: 'blender', version: expect.stringMatching(/^\d+\.\d+\.\d+$/) as string, python: expect.stringMatching(/^3\.\d+\.\d+$/) as string })
        await expect(call('ping')).resolves.toMatchObject({ app: 'blender', file: null })
        await expect(call('new_scene', { empty: false })).resolves.toMatchObject({ empty: false, objects: expect.arrayContaining(['Cube', 'Camera', 'Light']) as string[] })
        await expect(call('scene_info')).resolves.toMatchObject({ render: { camera: 'Camera' }, object_count: 3, objects: expect.arrayContaining([expect.objectContaining({ name: 'Cube', triangles: 12 }) as object]) as object[] })
        await expect(call('object_info', { name: 'Cube' })).resolves.toMatchObject({ mesh: { vertices: 8, faces: 6, triangles: 12 } })
        const missing = call('object_info', { name: 'Cub' })
        await expect(missing).rejects.toBeInstanceOf(WorkerError)
        await expect(missing).rejects.toMatchObject({ code: 'WORKER_REMOTE', remoteType: 'ValueError', message: expect.stringContaining("no object named 'Cub'. Close names: Cube.") as string })

        await expect(call('execute_python', { code: 'print("made")\nresult = {"location": bpy.data.objects["Cube"].location, "cube": bpy.data.objects["Cube"]}' }))
          .resolves.toMatchObject({ result: { location: [0, 0, 0], cube: { type: 'Object', name: 'Cube' } }, output: 'made\n' })
        await expect(call('execute_python', { code: 'def fail():\n    raise RuntimeError("boom")\nfail()' }))
          .resolves.toMatchObject({ error: { type: 'RuntimeError', message: 'boom', traceback: expect.stringContaining('line 2, in fail') as string } })

        const names = 'result = sorted(o.name for o in bpy.data.objects)'
        await call('execute_python', { code: 'bpy.data.objects["Light"].name = "Lamp"' })
        await expect(call('checkpoint')).resolves.toEqual({ checkpoint: 1 })
        await call('execute_python', { code: 'bpy.ops.mesh.primitive_monkey_add(location=(3, 0, 0))' })
        await expect(call('undo')).resolves.toEqual({ checkpoint: 1 })
        await expect(call('undo')).resolves.toEqual({ checkpoint: 0 })
        await expect(call('undo')).rejects.toMatchObject({ code: 'WORKER_REMOTE', message: expect.stringContaining('no earlier checkpoint') as string })
        await expect(python(names)).resolves.toEqual(['Camera', 'Cube', 'Light'])
        await call('execute_python', { code: 'bpy.data.objects["Light"].name = "Lamp"' })
        await expect(call('checkpoint')).resolves.toEqual({ checkpoint: 2 })
        await expect(call('undo')).resolves.toEqual({ checkpoint: 2 })
        await expect(python(names)).resolves.toEqual(['Camera', 'Cube', 'Lamp'])

        const before = 'result = [bpy.context.scene.camera.name, bpy.context.scene.render.engine, bpy.context.scene.render.resolution_x, len(bpy.data.objects), len(bpy.data.cameras), len(bpy.data.worlds), [list(m.diffuse_color) for m in bpy.data.materials]]'
        const settings = await python(before)
        const preview = join(dataRoot, 'previews', 'cube.png')
        await expect(call('render_preview', { path: preview, width: 256, height: 192, view: 'iso', shading: 'solid' }))
          .resolves.toMatchObject({ width: 256, height: 192, objects: 1, image: { path: preview, mime_type: 'image/png' } })
        expect(pngSize(await readFile(preview))).toEqual({ width: 256, height: 192 })
        const range = PixelRange.parse(await python(`PATH = ${JSON.stringify(preview)}\n${PIXEL_RANGE}`))
        expect(range.max - range.min).toBeGreaterThan(0.2)
        expect(range.distinct).toBeGreaterThan(10)
        await expect(call('render_preview', { path: join(dataRoot, 'previews', 'material.png'), width: 128, height: 128, shading: 'material', objects: ['Cube'] }))
          .resolves.toMatchObject({ shading: 'material', objects: 1 })
        await expect(python(before)).resolves.toEqual(settings)

        // A sheet of views holds each view as rendered alone, left to right, with nothing left behind but the sheet.
        const alone = Object.fromEntries(await Promise.all(['front', 'right'].map(async (view) => {
          const file = join(dataRoot, 'sheet', `${view}.png`)
          await call('render_preview', { path: file, width: 96, height: 64, view, shading: 'solid' })
          return [view, file] as const
        })))
        const sheet = join(dataRoot, 'sheet', 'both.png')
        await expect(call('render_preview', { path: sheet, width: 96, height: 64, views: ['front', 'right'], shading: 'solid' }))
          .resolves.toMatchObject({ views: ['front', 'right'], width: 96, height: 64, image: { path: sheet, width: 196, height: 64 } })
        expect(pngSize(await readFile(sheet))).toEqual({ width: 196, height: 64 })
        expect((await readdir(join(dataRoot, 'sheet'))).toSorted()).toEqual(['both.png', 'front.png', 'right.png'])
        // One function holds the check, so the names the scene replacement below reports stay as they were.
        const tiles = z.object({ front: z.number(), right: z.number(), gap: z.number() }).parse(await python(`
def compare_sheet():
    def pixels(path):
        img = bpy.data.images.load(path, check_existing=False)
        try:
            return img.size[0], list(img.pixels)
        finally:
            bpy.data.images.remove(img)
    width, sheet = pixels(${JSON.stringify(sheet)})
    def tile(left):
        return [sheet[((y * width) + left + x) * 4 + c] for y in range(64) for x in range(96) for c in range(3)]
    def rgb(path):
        values = pixels(path)[1]
        return [values[i * 4 + c] for i in range(96 * 64) for c in range(3)]
    def difference(a, b):
        return max(abs(x - y) for x, y in zip(a, b))
    return {'front': difference(tile(0), rgb(${JSON.stringify(alone.front)})), 'right': difference(tile(100), rgb(${JSON.stringify(alone.right)})),
            'gap': max(sheet[((32 * width) + 97) * 4 + c] for c in range(3))}
result = compare_sheet()
del compare_sheet
`))
        expect(tiles.front).toBeLessThan(0.01)
        expect(tiles.right).toBeLessThan(0.01)
        expect(tiles.gap).toBeLessThan(0.1)
        await expect(call('render_preview', { path: join(dataRoot, 'sheet', 'x.png'), view: 'top', views: ['front'] }))
          .rejects.toMatchObject({ message: expect.stringContaining('give view or views, not both') as string })

        const glb = join(dataRoot, 'game', 'assets', 'cube.glb')
        await expect(call('export_gltf', { path: glb, format: 'GLB', apply_modifiers: true, animations: true, selection: ['Cube'] }))
          .resolves.toMatchObject({ path: glb, format: 'GLB', objects: 1 })
        expect(new TextDecoder().decode((await readFile(glb)).subarray(0, 4))).toBe('glTF')
        const obj = join(dataRoot, 'exports', 'scene.obj')
        await expect(call('export_file', { path: obj, format: 'obj' })).resolves.toMatchObject({ path: obj, format: 'obj' })
        const blend = join(dataRoot, 'sources', 'cube.blend')
        await expect(call('save_blend', { path: blend })).resolves.toMatchObject({ path: blend })
        await expect(call('new_scene', { empty: true })).resolves.toEqual({ empty: true, objects: [], cleared: ['PATH', 'fail', 'img', 'levels', 'pixels'], cleared_count: 5 })
        await expect(call('import_file', { path: glb })).resolves.toMatchObject({ objects: ['Cube'], count: 1 })
        await expect(call('open_blend', { path: blend })).resolves.toMatchObject({ file: blend, object_count: 3 })

        const shot = join(dataRoot, 'renders', 'shot.png')
        await expect(call('render', { path: shot, width: 96, height: 64, engine: 'WORKBENCH' })).resolves.toMatchObject({ path: shot, width: 96, height: 64, camera: 'Camera' })
        expect(pngSize(await readFile(shot))).toEqual({ width: 96, height: 64 })
        await expect(call('python_api', { identifier: 'bpy.types.Object.location' })).resolves.toMatchObject({ kind: 'property', text: expect.stringContaining('location: float[3]') as string })
        await expect(call('python_api', { identifier: 'bpy.ops.mesh.primitive_cube_add' })).resolves.toMatchObject({ kind: 'operator', text: expect.stringContaining('size: float = 2') as string })
        // A name below a member follows pointer and collection properties to the type that has it.
        await expect(call('python_api', { identifier: 'bpy.types.Scene.render.engine' })).resolves.toMatchObject({
          kind: 'property', text: expect.stringMatching(/^bpy\.types\.Scene\.render\.engine \(property of bpy\.types\.RenderSettings\)\n- engine: enum/u) as string,
        })
        await expect(call('python_api', { identifier: 'bpy.context.scene.render.image_settings.file_format' })).resolves.toMatchObject({
          kind: 'property', text: expect.stringContaining('(property of bpy.types.ImageFormatSettings)') as string,
        })
        await expect(call('python_api', { identifier: 'bpy.data.objects.new' })).resolves.toMatchObject({
          kind: 'function', text: expect.stringContaining('(function of bpy.types.BlendDataObjects)') as string,
        })
        await expect(call('python_api', { identifier: 'bpy.types.Object.material_slots.material' })).resolves.toMatchObject({
          kind: 'property', text: expect.stringContaining('(property of bpy.types.MaterialSlot)') as string,
        })
        await expect(call('python_api', { identifier: 'bpy.types.Scene.rendr.engine' }))
          .rejects.toMatchObject({ message: expect.stringContaining('\'rendr\' is not a member of bpy.types.Scene. Close names: render.') as string })
        await expect(call('python_api', { identifier: 'bpy.types.Scene.frame_start.x' }))
          .rejects.toMatchObject({ message: expect.stringContaining('\'frame_start\' is not a pointer or collection property of bpy.types.Scene.') as string })
      } finally {
        await worker.close(3000)
      }
      await expect(worker.exited).resolves.toEqual({ code: 0, signal: null })
    }, 240_000)

    it('serves the tools through a supervised worker', async () => {
      const options: BlenderServerOptions = { ...OPTIONS, backend, dataRoot }
      const workerSpec = await spec()
      const workers = new BlenderWorkers(options, {
        host,
        workerScript: async () => await materializePayload(new URL('../py/wasd_blender_worker.py', import.meta.url), dataRoot),
        modelLibrary: async () => await materializeModelLibrary(dataRoot),
        bundledRoot: BUNDLED_ROOT,
        start: async (startSpec, signal) => await JsonLineWorker.start(startSpec, signal),
      })
      const start = serverWiring
        ? async (signal: AbortSignal, scope: AppWorkerScope) => await workers.start(signal, scope)
        : async (signal: AbortSignal) => await JsonLineWorker.start(workerSpec, signal)
      const pool = new WorkerPool({
        app: 'Blender', root: join(dataRoot, 'workers'), start, takeNotes: () => workers.takeNotes(), maxWorkers: options.maxWorkers,
        minAvailableMemoryBytes: options.minAvailableMemoryBytes, idleTimeoutMs: options.workerIdleTimeoutMs,
        reclaimIdleMs: options.workerReclaimIdleMs, requestTimeoutMs: options.requestTimeoutMs, maxTimeoutMs: options.toolCallTimeoutMs,
        closeGraceMs: options.graceMs,
      })
      const tools = new Map(blenderTools({
        call: async (method, params, callOptions) => await pool.call(SESSION, method, params, callOptions),
        takeNotes: () => pool.takeNotes(SESSION),
        stopWorker: async signal => await pool.stopWorker(SESSION, signal),
        dataRoot,
        requestTimeoutMs: options.requestTimeoutMs,
        maxTimeoutMs: options.toolCallTimeoutMs,
      }, {
        run: () => Promise.reject(new Error('no script runs in this test')), runAndRead: () => Promise.reject(new Error('no script runs in this test')),
      }, options, new SourceCopies(), new ModelHandOvers(dataRoot)).map(tool => [tool.name, tool]))
      const run = async (tool: string, args: Record<string, unknown> = {}) => await tools.get(tool)!.run(args, new AbortController().signal)
      try {
        const started = new RegExp(`^Blender \\d+\\.\\d+\\.\\d+ started \\(${runtime}, Python 3\\.\\d+\\.\\d+\\) with its default scene\\.\\n\\n`, 'u')
        const first = await run('new_scene', { empty: false })
        expect(first.text.replace(serverWiring ? started : /^/, '')).toBe('Started a new scene with Cube, Light, Camera.')
        if (serverWiring) expect(first.text).toMatch(started)
        await expect(run('execute_python', { code: 'raise ValueError("bad input")' })).resolves.toMatchObject({ isError: true, text: expect.stringContaining('ValueError: bad input') as string })
        if (serverWiring) {
          // The server names its copy of the model library to the worker it starts.
          const imported = await run('execute_python', { code: 'from wasd_model import *\nresult = [box.__module__, finish.__module__]' })
          expect(imported.text).toContain('["wasd_model.shapes","wasd_model.finish"]')
        }
        const preview = await run('render_preview', { width: 200, height: 100, view: 'front' })
        expect(preview.text).toMatch(/^Rendered a 200x100 solid preview \(front view\) of 1 objects\./)
        expect(pngSize(preview.images![0]!.data!)).toEqual({ width: 200, height: 100 })
        // A change and the look at it in one call: four views of 512 pixels, scaled down to the 768-pixel image the agent sees.
        const previews = async (): Promise<string[]> => (await readdir(join(dataRoot, 'previews'))).toSorted()
        const kept = await previews()
        const changed = await run('execute_python', {
          code: 'bpy.data.objects["Cube"].scale = (1, 1, 2)\nprint("taller")', preview: { views: ['front', 'right', 'top', 'iso'] },
        })
        expect(changed.text).toMatch(new RegExp('^output:\ntaller\n\nRendered a solid preview of 1 objects in 4 views of 512x512, '
          + 'left to right and top to bottom: front, right, top, iso\\.', 'u'))
        expect(pngSize(changed.images![0]!.data!)).toEqual({ width: 768, height: 768 })
        expect(await previews()).toEqual(kept)
        const glb = join(dataRoot, 'tool-export', 'scene.glb')
        await expect(run('export_gltf', { path: glb })).resolves.toMatchObject({ text: expect.stringContaining(`to ${glb} (GLB, `) as string })
        // close_session quits Blender, and the next call starts a fresh one with its default scene and no word of lost work.
        const later = 'A later call starts a fresh Blender with its default scene.'
        await expect(run('close_session')).resolves.toEqual({ text: `Blender quit, so another agent can start one. ${later}` })
        await expect(run('close_session')).resolves.toEqual({ text: `Blender was not running, so nothing closed. ${later}` })
        const reopened = await run('new_scene', { empty: false })
        expect(reopened.text.replace(serverWiring ? started : /^/, '')).toBe('Started a new scene with Cube, Light, Camera.')
        if (serverWiring) expect(reopened.text).toMatch(started)
      } finally {
        await pool.close()
      }
    }, 240_000)

    it('imports the wasd_model library in executed code, script runs, and build_models scripts, and builds models with it into a game that keeps their sources', async () => {
      const library = await materializeModelLibrary(dataRoot)
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: library }
      const where = [join(library, 'wasd_model', '__init__.py'), 'wasd_model.shapes']
      const imported = 'from wasd_model import *\nimport wasd_model\n'
      const folder = await mkdtemp(join(tmpdir(), 'dsh-blender-e2e-models-'))
      onTestFinished(async () => { await rm(folder, { recursive: true, force: true }) })
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        const reply = await worker.request('execute_python', { code: `${imported}result = [wasd_model.__file__, box.__module__]` }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(reply).result).toEqual(where)
        // A session starts with Blender's default scene, whose untouched Cube finish leaves out of the model.
        const crate = join(folder, 'session', 'crate.glb')
        const finished = await worker.request('execute_python', {
          code: 'options(atlas=256)\nbox(\'Crate\', (0.4, 0.4, 0.4), at=(0, 0, 0.2), mat=material(\'wood\'))\n'
            + `result = finish(${JSON.stringify(crate)})['notes']`,
        }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(finished).result).toContain('Left out Blender\'s default Cube, which the scene still had as Blender made it.')
        expect(glbNodeNames(await readFile(crate))).toEqual(['Crate'])
      } finally {
        await worker.close(3000)
      }
      const [command = '', ...rest] = await argv(dataRoot)
      const launch: ScriptLaunch = {
        backend: backend === 'app' ? 'app' : 'bpy', shipped: false, repair: '', argv: [command, ...rest], env, notes: [], loadMs: 0, loaded: () => {},
      }
      const scripts = new BlenderScripts({ ...OPTIONS, backend, dataRoot }, { launch: async () => launch, machine: nodeMachine() })
      await writeFile(join(folder, 'library.py'), `import json, os\n${imported}with open(os.path.join(os.environ['WASD_OUTPUT_DIR'], 'library.json'), 'w') as out:\n`
        + '    json.dump([wasd_model.__file__, box.__module__], out)\n')
      const ran = await scripts.run({ script: join(folder, 'library.py'), runs: [{ args: [] }], timeoutMs: 120_000, callTimeoutMs: 240_000 }, new AbortController().signal)
      expect(ran.runs[0]).toMatchObject({ status: 'finished', exitCode: 0 })
      expect(JSON.parse(await readFile(join(ran.runs[0]!.folder, 'files', 'library.json'), 'utf8'))).toEqual(where)
      for (const name of ['brazier', 'misspelled']) await cp(join(MODEL_SCRIPTS, `${name}.py`), join(folder, `${name}.py`))
      const dependencies = {
        call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot, requestTimeoutMs: 120_000,
        maxTimeoutMs: 240_000,
      }
      const build = blenderTools(dependencies, scripts, OPTIONS, new SourceCopies(), new ModelHandOvers(dataRoot)).find(tool => tool.name === 'build_models')!
      const sheet = join(folder, 'sheets', 'props.png')
      // The models go into a game, outside of which their scripts lie, so a built model's sources get a copy in the game.
      const game = join(folder, 'game')
      await mkdir(game)
      await writeFile(join(game, 'project.godot'), '')
      const models = ['brazier', 'misspelled'].map(name => ({ script: join(folder, `${name}.py`), glb: join(game, 'models', `${name}.glb`) }))
      const result = await build.run({ models, sheet }, new AbortController().signal)
      expect(result.isError, result.text).toBeUndefined()
      expect(result.text).toMatch(/^Built 1 of 2 models in \d+ s, 2 at a time \(Blender \d+\.\d+\.\d+\)\. /u)
      expect(result.text).toContain('Coals<Brazier 0 0.55 0')
      expect(result.text).toContain('\nmisspelled  FAILED at misspelled.py line 4: ValueError: material: unknown kind \'leathr\'')
      expect(result.images?.map(image => image.mimeType)).toEqual(['image/jpeg', 'image/jpeg'])
      for (const file of ['game/models/brazier.glb', 'brazier.blend', 'brazier.json', 'sheets/props.png']) expect(existsSync(join(folder, file)), file).toBe(true)
      expect(existsSync(join(game, 'models', 'misspelled.glb'))).toBe(false)
      // The .blend, which an upload carries off the computer, names neither the user's home folder, where Blender starts
      // its file browser, nor the temporary folder its images were baked in.
      const saved = zstdDecompressSync(await readFile(join(folder, 'brazier.blend')))
      expect(saved.includes('//brazier_color.jpg')).toBe(true)
      for (const named of [homedir(), 'wasd_model_']) expect(saved.includes(named), named).toBe(false)
      const kept = join(game, 'assets', 'blend', basename(folder))
      expect(result.text).toContain(`The game keeps copies of the scripts outside it, with their modules and .blend files, in ${kept}: `)
      for (const file of ['brazier.py', 'brazier.blend', 'brazier.json']) expect(existsSync(join(kept, file)), file).toBe(true)
      expect(existsSync(join(kept, 'misspelled.py'))).toBe(false)
      await expect(readFile(join(game, 'assets', 'blend', '.gdignore'), 'utf8')).resolves.toBe('')
    }, 240_000)

    it('ends the mortar of a blocks() wall behind the stones at an opening, so the opening shows stone', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Wall's doorway is x 0.6 to 1.4 and z 0 to 1.5 from its left bottom corner: x -0.4 to 0.4 in the model. House's
        // door top at 2.1 m loses its course joint to the window top at 2.2 m, so no stone crosses the door below 2.2 m,
        // x -1.5 to -0.6 in the model. Bare's unbeveled stones lean at the jambs of its doorway, whose courses end at 1/3,
        // 2/3, 1, and 1.5 m: rays from the doorway's middle toward the jambs, away from the joints, meet their stones.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'from mathutils.bvhtree import BVHTree',
            'wall = blocks(\'Wall\', (2.0, 0.5, 2.0), at=(0, 0, 1.0), rows=6, cols=4, holes=[(0.6, 0.0, 1.4, 1.5)])',
            'house = blocks(\'House\', (4.0, 0.3, 3.0), at=(0, 2, 1.5), rows=8, holes=[(0.5, 0.0, 1.4, 2.1), (2.5, 1.0, 3.5, 2.2)])',
            'bare = blocks(\'Bare\', (2.0, 0.3, 2.0), at=(0, 4, 1.0), rows=6, cols=4, bevel=0, holes=[(0.6, 0.0, 1.4, 1.5)])',
            'mortar = lambda ob: [p.center for p in ob.data.polygons if p.material_index == 1]',
            'tree = BVHTree.FromPolygons([v.co for v in bare.data.vertices], [p.vertices for p in bare.data.polygons])',
            'hits = []',
            'for low, high in ((0, 1 / 3), (1 / 3, 2 / 3), (2 / 3, 1), (1, 1.5)):',
            '    for z in (low + share * (high - low) for share in (0.3, 0.4, 0.5, 0.6, 0.7)):',
            '        for y in (3.88, 3.92, 3.96, 4.0, 4.04, 4.08, 4.12):',
            '            for dx in (-1, 1):',
            '                index = tree.ray_cast(Vector((0, y, z)), Vector((dx, 0, 0)), 1.0)[2]',
            '                hits.append(\'none\' if index is None else (\'mortar\' if bare.data.polygons[index].material_index else \'stone\'))',
            'result = [len(mortar(wall)), sum(1 for c in mortar(wall) if -0.4 < c.x < 0.4 and c.z < 1.5),',
            '          sum(1 for c in mortar(house) if -1.5 < c.x < -0.6 and c.z < 2.2), hits.count(\'stone\'), hits.count(\'mortar\')]',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        const [faces, inDoorway, inHouseDoor, stone, mortar] = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])
          .parse(PythonReply.parse(reply).result)
        expect(faces).toBeGreaterThan(0)
        expect([inDoorway, inHouseDoor]).toEqual([0, 0])
        // 280 rays; a stone's chipped corner may let one or two through to the mortar.
        expect(stone + mortar).toBe(280)
        expect(mortar).toBeLessThan(6)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('keeps the stones of a blocks() floor and of a thick wall close to its box, and unbeveled stones sharp', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Floor is laid flat, 10 cm thick, of flags 2 m long; Thick is 60 cm deep, of stones 20 cm long; Bare has no bevel,
        // and one of its chipped corners meets a face at 27 degrees.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'floor = blocks(\'Floor\', (4, 0.1, 4), at=(0, 0, 0.05), rot=(90, 0, 0), rows=2, cols=2)',
            'thick = blocks(\'Thick\', (2, 0.6, 1), at=(0, 3, 0.5), rows=8, cols=10)',
            'bare = blocks(\'Bare\', (2, 0.3, 1.5), at=(0, 6, 0.75), bevel=0, seed=2)',
            'stone = lambda ob: [ob.data.vertices[i].co for p in ob.data.polygons if p.material_index == 0 for i in p.vertices]',
            'bm = bmesh.new()',
            'bm.from_mesh(bare.data)',
            'soft = [e for e in bm.edges if e.smooth and len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(20)]',
            'result = [max(abs(v.z - 0.05) for v in stone(floor)) - 0.05, max(abs(v.x) for v in stone(thick)) - 1,',
            '          max(abs(v.y - 3) for v in stone(thick)) - 0.3, len(soft)]',
            'bm.free()',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        const [floorOut, thickEnds, thickFaces, softEdges] = z.tuple([z.number(), z.number(), z.number(), z.number()])
          .parse(PythonReply.parse(reply).result)
        expect(floorOut).toBeLessThan(0.02)
        expect(thickEnds).toBeLessThan(0.01)
        expect(thickFaces).toBeLessThan(0.02)
        // Edges sharper than 20 degrees, such as those of a chipped corner, shade sharp.
        expect(softEdges).toBe(0)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('keeps the mortar of blocks() under the stones seen from above, to a tiled wall\'s foot and a floor tile\'s edges, and across the corners of a block of sides=4', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Rays down onto the top of Tile, a wall that tiles along X, and of the front wall of Block, an unbeveled block of
        // sides=4, and rays in from both sides at each of Block's corners, count the stone, mortar, and nothing they meet;
        // so do rays along Tile's foot, 4 mm up, and rays across the corners of Block and of Pillar, a beveled block of
        // sides=4, 3 and 5 cm inside the corner, at and 2 mm beside each course joint. Flipped is Tile upside down.
        // Floor, a tile laid flat, has its courses along X, so copies on a grid meet at its front and back edges too.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'from mathutils.bvhtree import BVHTree',
            'tile = blocks(\'Tile\', (2, 0.3, 1.5), at=(0, 0, 0.75), tile=True)',
            'flipped = blocks(\'Flipped\', (2, 0.3, 1.5), at=(0, -3, 0.75), rot=(180, 0, 0), tile=True)',
            'block = blocks(\'Block\', (1, 1, 1.5), at=(0, 3, 0.75), rows=6, cols=3, sides=4, bevel=0, seed=1)',
            'pillar = blocks(\'Pillar\', (0.7, 0.7, 2.1), at=(3, 3, 1.05), rows=12, sides=4, gap=0.008, seed=4)',
            'floor = blocks(\'Floor\', (4, 0.1, 4), at=(0, 7, 0.05), rot=(90, 0, 0), rows=2, cols=2, tile=True)',
            'def hits(ob, rays):',
            '    tree = BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices], [p.vertices for p in ob.data.polygons])',
            '    found = [0, 0, 0]',
            '    for origin, direction in rays:',
            '        index = tree.ray_cast(Vector(origin), Vector(direction), 10.0)[2]',
            '        found[2 if index is None else ob.data.polygons[index].material_index] += 1',
            '    return found',
            'mortar = lambda ob, axis: [(ob.matrix_world @ ob.data.vertices[i].co)[axis] for p in ob.data.polygons if p.material_index == 1 for i in p.vertices]',
            'down = (0, 0, -1)',
            'over_tile = [((-0.9 + 0.01 * i, -0.08 + 0.02 * j, 5), down) for i in range(181) for j in range(9)]',
            'over_block = [((-0.45 + 0.01 * i, 2.53 + 0.02 * j, 5), down) for i in range(91) for j in range(7)]',
            'corners = [ray for sx in (-1, 1) for sy in (-1, 1) for j in range(7) for r in range(6) for s in range(6)',
            '           for at in [(0.47 - 0.02 * j, 0.25 * r + 0.05 + 0.03 * s)]',
            '           for ray in (((2 * sx, 3 + sy * at[0], at[1]), (-sx, 0, 0)), ((sx * at[0], 3 + 2 * sy, at[1]), (0, -sy, 0)))]',
            'foot = [((-0.95 + 0.005 * i, -1, 0.004), (0, 1, 0)) for i in range(381)]',
            'def across(x, y, w, h, rows):',
            '    return [(corner + normal * inside - direction * 2, direction) for k in range(1, rows) for dz in (-0.002, 0, 0.002)',
            '            for sx in (-1, 1) for sy in (-1, 1) for a in (math.radians(30), math.radians(45), math.radians(60))',
            '            for inside in (0.03, 0.05) for corner in [Vector((x + sx * w / 2, y + sy * w / 2, h * k / rows + dz))]',
            '            for direction, normal in [(Vector((sx * math.cos(a), -sy * math.sin(a), 0)), Vector((-sx * math.sin(a), -sy * math.cos(a), 0)))]]',
            'result = [hits(tile, over_tile), hits(block, over_block), hits(block, corners), hits(tile, foot), hits(block, across(0, 3, 1, 1.5, 6)),',
            '          hits(pillar, across(3, 3, 0.7, 2.1, 12)), min(mortar(tile, 2)), 1.5 - max(mortar(tile, 2)), min(mortar(flipped, 2)),',
            '          1.5 - max(mortar(flipped, 2)), min(mortar(floor, 1)) - 5, 9 - max(mortar(floor, 1))]',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        const Hits = z.tuple([z.int(), z.int(), z.int()])
        const [
          tileTop, blockTop, blockCorners, tileFoot, blockAcross, pillarAcross,
          tileBottom, tileHigh, flippedBottom, flippedHigh, floorFront, floorBack,
        ] = z.tuple([
          Hits, Hits, Hits, Hits, Hits, Hits, z.number(), z.number(), z.number(), z.number(), z.number(), z.number(),
        ]).parse(PythonReply.parse(reply).result)
        // Seen from above, mortar shows only in the joints between the top stones.
        expect(tileTop[2]).toBe(0)
        expect(tileTop[1]).toBeLessThan(tileTop[0] / 10)
        expect(blockTop[2]).toBe(0)
        expect(blockTop[1]).toBeLessThan(blockTop[0] / 10)
        expect(blockCorners[0] + blockCorners[1]).toBe(2016)
        expect(blockCorners[1]).toBeLessThan(40)
        // No ray passes along a tile's foot or across a corner's course joint; a tile wall's mortar stops below the stones
        // at the model's top and reaches 1 mm from the model's bottom, whichever way up the wall stands.
        expect([tileFoot[2], blockAcross[2], pillarAcross[2]]).toEqual([0, 0, 0])
        expect(Math.max(tileBottom, flippedBottom)).toBeLessThan(0.002)
        expect(Math.min(tileHigh, flippedHigh)).toBeGreaterThan(0.012)
        expect(Math.max(floorFront, floorBack)).toBeLessThan(0.002)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('keeps the faces and children of parts where they are when a parent becomes a part after its children', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Each mesh reports its pivot and its lowest and highest z in the model; the empty reports its position.
        const reply = await worker.request('execute_python', {
          code: 'from wasd_model import *\n'
            + 'body = box(\'Body\', (1, 2, 0.6), at=(0, 0, 1))\n'
            + 'leg = box(\'Leg\', (0.2, 0.2, 0.8), at=(0.3, -0.7, 0.4))\n'
            + 'foot = part(box(\'Foot\', (0.2, 0.3, 0.1), at=(0.3, -0.8, 0.05)), pivot=(0.3, -0.7, 0.1), parent=leg)\n'
            + 'part(leg, pivot=(0.3, -0.7, 0.8), parent=body)\n'
            + 'hand = empty(\'Hand\', (0.5, -1.0, 1.2), parent=body)\n'
            + 'part(body, pivot=(0, 0, 0.7))\n'
            + 'part(leg, pivot=(0.3, -0.7, 0.75))\n'
            + 'where = lambda ob: [round(c, 4) + 0.0 for c in ob.matrix_world.translation]\n'
            + 'heights = lambda ob: [round(f((ob.matrix_world @ v.co).z for v in ob.data.vertices), 4) + 0.0 for f in (min, max)]\n'
            + 'result = {**{ob.name: where(ob) + heights(ob) for ob in (body, leg, foot)}, \'Hand\': where(hand)}',
        }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(reply).result).toEqual({
          Body: [0, 0, 0.7, 0.7, 1.3], Leg: [0.3, -0.7, 0.75, 0, 0.8], Foot: [0.3, -0.7, 0.1, 0, 0.1], Hand: [0.5, -1, 1.2],
        })
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('makes what followed any joined object follow the joined one where it is, and keeps a joined child and parent in place', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Horse joins a new head before a body whose legs and knob follow it; Limb joins a hand before the arm it follows,
        // which follows Root. Each object reports its parent and position; heights are Horse's and Limb's lowest and highest z.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'body = part(box(\'Body\', (0.6, 1.0, 0.4), at=(0, 0, 0.5)), pivot=(0, 0, 0.5))',
            'legs = [part(box(f\'Leg{i}\', (0.1, 0.1, 0.3), at=(x, 0, 0.15)), pivot=(x, 0, 0.3), parent=body) for i, x in enumerate((-0.15, 0.15))]',
            'knob = empty(\'Knob\', (0, -0.5, 0.7), parent=body)',
            'horse = join(\'Horse\', [box(\'Head\', (0.3, 0.3, 0.3), at=(0, -0.6, 0.8)), body])',
            'root = part(box(\'Root\', (0.2, 0.2, 0.2), at=(0, 3, 1.5)), pivot=(0, 3, 1.5))',
            'arm = part(box(\'Arm\', (0.6, 1.0, 0.4), at=(0, 3, 0.5)), pivot=(0, 3, 0.5), parent=root)',
            'hand = part(box(\'Hand\', (0.1, 0.1, 0.3), at=(0.2, 3, 0.15)), pivot=(0.2, 3, 0.3), parent=arm)',
            'limb = join(\'Limb\', [hand, arm])',
            'where = lambda ob: [round(c, 4) + 0.0 for c in ob.matrix_world.translation]',
            'heights = lambda ob: [round(f((ob.matrix_world @ v.co).z for v in ob.data.vertices), 4) + 0.0 for f in (min, max)]',
            'result = {ob.name: [ob.parent.name if ob.parent else None, *where(ob)] for ob in (horse, *legs, knob, limb)}',
            'result[\'heights\'] = heights(horse) + heights(limb)',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(reply).result).toEqual({
          Horse: [null, 0, 0, 0], Leg0: ['Horse', -0.15, 0, 0.3], Leg1: ['Horse', 0.15, 0, 0.3], Knob: ['Horse', 0, -0.5, 0.7],
          Limb: ['Root', 0.2, 3, 0.3], heights: [0.3, 0.95, 0, 0.7],
        })
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('refuses a join whose result would follow an object that follows a joined one, changing nothing', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Hand follows Arm, which follows Torso. Joined first with Torso, Hand would leave the result following Arm, which
        // follows Torso, a part of the result; joined after Torso, Hand is used up and Arm follows the result.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'torso = part(box(\'Torso\', (0.4, 0.3, 0.6), at=(0, 0, 1.0)), pivot=(0, 0, 1.0))',
            'arm = part(box(\'Arm\', (0.4, 0.1, 0.1), at=(0.4, 0, 1.2)), pivot=(0.2, 0, 1.2), parent=torso)',
            'hand = part(box(\'Hand\', (0.1, 0.1, 0.1), at=(0.65, 0, 1.2)), pivot=(0.6, 0, 1.2), parent=arm)',
            'state = lambda: [[ob.name, ob.parent and ob.parent.name, len(ob.data.vertices), len(ob.modifiers), [list(row) for row in ob.matrix_world]]',
            '                 for ob in (torso, arm, hand)]',
            'before = state()',
            'try:',
            '    join(\'Body\', [hand, torso])',
            '    refusal = None',
            'except ValueError as error:',
            '    refusal = str(error)',
            'unchanged = state() == before',
            'body = join(\'Body\', [torso, hand])',
            'result = [refusal, unchanged, {ob.name: ob.parent and ob.parent.name for ob in bpy.data.objects if ob.name in (\'Body\', \'Arm\', \'Hand\')}]',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(reply).result).toEqual([
          'join: Hand follows Arm, which follows Torso, also in objs, so the result cannot follow Arm: put Torso first in objs, or add Arm to them',
          true, { Body: null, Arm: 'Body' },
        ])
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('names the highest joined object in a join refusal, offers to add the objects between only when all are meshes, and joins either way', async () => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        // Chains A and B are Hips > Torso > Arm > Wrist > Hand, with Head on Torso; Flash follows the empty Muzzle on Gun.
        // Each refused join is then made by one of its remedies: the highest joined object first, or the objects between added.
        const reply = await worker.request('execute_python', {
          code: [
            'from wasd_model import *',
            'before = {ob.name for ob in bpy.data.objects}',
            'def chain(s):',
            '    hips = part(box(f\'Hips{s}\', (0.3, 0.2, 0.2), at=(0, 0, 1.0)), pivot=(0, 0, 1.0))',
            '    torso = part(box(f\'Torso{s}\', (0.4, 0.3, 0.5), at=(0, 0, 1.35)), pivot=(0, 0, 1.1), parent=hips)',
            '    part(box(f\'Head{s}\', (0.2, 0.2, 0.2), at=(0, 0, 1.75)), pivot=(0, 0, 1.6), parent=torso)',
            '    arm = part(box(f\'Arm{s}\', (0.3, 0.1, 0.1), at=(0.35, 0, 1.5)), pivot=(0.2, 0, 1.5), parent=torso)',
            '    wrist = part(box(f\'Wrist{s}\', (0.1, 0.1, 0.1), at=(0.55, 0, 1.5)), pivot=(0.5, 0, 1.5), parent=arm)',
            '    return hips, torso, arm, wrist, part(box(f\'Hand{s}\', (0.1, 0.1, 0.1), at=(0.65, 0, 1.5)), pivot=(0.6, 0, 1.5), parent=wrist)',
            'def refusal(objs):',
            '    try:',
            '        join(\'Refused\', objs)',
            '    except ValueError as error:',
            '        return str(error)',
            '(hips_a, torso_a, arm_a, wrist_a, hand_a), (hips_b, torso_b, arm_b, wrist_b, hand_b) = chain(\'A\'), chain(\'B\')',
            'gun = part(box(\'Gun\', (0.4, 0.1, 0.1), at=(0, 3, 1)), pivot=(0, 3, 1))',
            'flash = part(box(\'Flash\', (0.1, 0.1, 0.1), at=(0.3, 3, 1)), pivot=(0.25, 3, 1), parent=empty(\'Muzzle\', (0.25, 3, 1), parent=gun))',
            'refusals = [refusal([hand_a, hips_a]), refusal([hand_b, arm_b, hips_b]), refusal([flash, gun])]',
            'join(\'JoinedA\', [hips_a, hand_a])',
            'join(\'JoinedB\', [hand_b, arm_b, hips_b, wrist_b, torso_b])',
            'join(\'JoinedGun\', [gun, flash])',
            'result = [refusals, {ob.name: ob.parent and ob.parent.name for ob in bpy.data.objects if ob.name not in before}]',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        expect(PythonReply.parse(reply).result).toEqual([
          [
            'join: HandA follows WristA, which follows HipsA, also in objs, so the result cannot follow WristA: put HipsA first in objs, or add WristA, ArmA and TorsoA to them',
            'join: HandB follows WristB, which follows HipsB, also in objs, so the result cannot follow WristB: put HipsB first in objs, or add WristB and TorsoB to them',
            'join: Flash follows Muzzle, which follows Gun, also in objs, so the result cannot follow Muzzle: put Gun first in objs',
          ],
          {
            JoinedA: null, TorsoA: 'JoinedA', HeadA: 'TorsoA', ArmA: 'TorsoA', WristA: 'ArmA', JoinedB: null, HeadB: 'JoinedB', JoinedGun: null,
            Muzzle: 'JoinedGun',
          },
        ])
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    /**
     * Models that show how the finishing step brightens material presets, built once in one worker for the tests that
     * read them. `tones` is two floors 2 m square and boxes 40 cm on a side; the names of the floors, of the light fur
     * and stone boxes, Pale and Plate, of the fur box Critter, and of the half-tinted box give them piece tones close to
     * the middle one. A red fur box of the same size, Glove, whose name does the same, is built alone after them, so
     * that it changes nothing in their atlas. `stones` is four stone boxes, which piece tones from 0.05 to 0.8 set
     * apart, built with a material each, with one material that they share, and with that material shared with a wall
     * of blocks. `stacks` is four stone slabs 1.5 cm apart, whose facing sides the crease shading darkens, built with the
     * default crease shading, with ao 0.5, and with ao 0.75.
     */
    let toneBuilds: Promise<ToneReply> | undefined
    const buildTones = async (): Promise<ToneReply> => {
      const env = { ...childEnvironment(process.env), [MODEL_LIBRARY_VARIABLE]: await materializeModelLibrary(dataRoot) }
      const worker = await JsonLineWorker.start({ ...await spec(), env })
      try {
        const reply = await worker.request('execute_python', {
          code: [
            'import os',
            'from wasd_model import *',
            PART_COLORS,
            `folder = ${JSON.stringify(join(dataRoot, 'tones'))}`,
            // A texture set whose color map is one grey, #808080.
            'panel = os.path.join(folder, \'panel\')',
            'os.makedirs(panel, exist_ok=True)',
            'image = bpy.data.images.new(\'Panel\', 4, 4)',
            'image.pixels[:] = (128 / 255, 128 / 255, 128 / 255, 1.0) * 16',
            'image.filepath_raw = os.path.join(panel, \'panel_color.png\')',
            'image.file_format = \'PNG\'',
            'image.save()',
            'bpy.data.images.remove(image)',
            'options(atlas=512)',
            'side = (0.4, 0.4, 0.4)',
            'floor = (2, 2, 0.05)',
            'fur = lambda name: material(\'fur\', color=\'#6e6258\', name=name)',
            'box(\'Flagstone\', floor, at=(0, 0, 0.025), mat=material(\'stone\', color=\'#6e6258\', name=\'Stone\'))',
            'box(\'Deck\', floor, at=(3, 0, 0.025), mat=material(\'wood\', color=\'#3b2a1c\', color2=\'#8a6a48\', name=\'Wood\'))',
            'box(\'Pelt\', side, at=(0, 3, 0.2), mat=material(\'fur\', color=\'#f0f0f0\', color2=\'#202020\', name=\'Pelt\'))',
            'box(\'Pale\', side, at=(1.5, 3, 0.2), mat=material(\'fur\', color=\'#f0f0f0\', name=\'Pale\'))',
            'box(\'Plate\', side, at=(3, 3, 0.2), mat=material(\'stone\', color=\'#f0f0f0\', name=\'Chalk\'))',
            'box(\'Panel\', side, at=(4.5, 3, 0.2), mat=pbr(panel, tint=\'#c0a080\', wear=0, dirt=0, name=\'Panel\'))',
            'box(\'Critter\', side, at=(6, 3, 0.2), mat=fur(\'Fur\'))',
            'tint(box(\'Tinted\', side, at=(7.5, 3, 0.2), mat=fur(\'Sooted\')), \'#1e1612\')',
            'tint(box(\'Blotched\', side, at=(9, 3, 0.2), mat=fur(\'Smudged\')), \'#1e1612\', amount=0.5)',
            'tones = {row[\'material\']: row for row in finish(os.path.join(folder, \'tones.glb\'))[\'colors\']}',
            'measured = parts(os.path.join(folder, \'tones.glb\'))',
            'clipped = {name: measured[name][\'clipped\'] for name in (\'Pale\', \'Plate\')}',
            'options(atlas=512)',
            'box(\'Glove\', side, at=(0, 0, 0.2), mat=material(\'fur\', color=\'#ff3020\', name=\'Red\'))',
            'tones.update((row[\'material\'], row) for row in finish(os.path.join(folder, \'red.glb\'))[\'colors\'])',
            'clipped[\'Glove\'] = parts(os.path.join(folder, \'red.glb\'))[\'Glove\'][\'clipped\']',
            'names = (\'Stone\', \'Block\', \'Slab\', \'Boulder\')',
            'stones = {}',
            'for build in (\'own\', \'shared\', \'walled\'):',
            '    options(density=128)',
            '    shared = material(\'stone\', color=\'#8a8278\', dirt=1)',
            '    for i, name in enumerate(names):',
            '        own = material(\'stone\', color=\'#8a8278\', dirt=1) if build == \'own\' else shared',
            '        box(name, (0.5, 0.5, 0.5), at=(i, 0, 0.25), mat=own)',
            '    if build == \'walled\':',
            '        blocks(\'Wall\', (3, 0.4, 2), at=(1.5, 2.5, 1), rows=10, cols=8, mat=shared, mortar=shared)',
            '    finish(os.path.join(folder, f\'{build}.glb\'))',
            '    measured = parts(os.path.join(folder, f\'{build}.glb\'))',
            '    stones[build] = {name: measured[name][\'luminance\'] for name in names}',
            'stacks = []',
            'for ao in (None, 0.5, 0.75):',
            '    options(atlas=256)',
            '    if ao is not None:',
            '        options(ao=ao)',
            '    slabs = material(\'stone\', color=\'#6e6258\', name=\'Slabs\')',
            '    for i in range(4):',
            '        box(f\'Slab{i}\', (0.4, 0.4, 0.04), at=(0, 0, 0.02 + 0.055 * i), mat=slabs)',
            '    stacks.append(finish(os.path.join(folder, f\'stack{len(stacks)}.glb\'))[\'colors\'])',
            'result = {\'tones\': tones, \'clipped\': clipped, \'stones\': stones, \'stacks\': stacks, \'ao\': options()[\'ao\']}',
          ].join('\n'),
        }, { timeoutMs: 120_000 })
        return ToneReply.parse(PythonReply.parse(reply).result)
      } finally {
        await worker.close(3000)
      }
    }
    // A failed build is forgotten, so that the e2e config's retries build again instead of rethrowing its error.
    const toneModels = async (): Promise<ToneReply> => await (toneBuilds ??= buildTones().catch((error: unknown) => {
      toneBuilds = undefined
      throw error
    }))

    it('brings a stone floor of the middle piece tone to about the luminance of the color it asked for', async () => {
      const { tones: { Stone } } = await toneModels()
      expect(Stone).toMatchObject({ kind: 'stone', asked: ['#6e6258'] })
      // The stone's pattern alone averages about 0.91 of its middle tone; the floor is flat, so wear, dirt, and the
      // crease shading barely change it.
      expect(toneRatio(Stone)).toBeGreaterThan(0.95)
      expect(toneRatio(Stone)).toBeLessThan(1.05)
    }, 240_000)

    it('brings a material with color and color2 to about the luminance of the linear middle of its two tones', async () => {
      const { tones: { Wood } } = await toneModels()
      expect(Wood).toMatchObject({ kind: 'wood', asked: ['#3b2a1c', '#8a6a48'] })
      expect(toneRatio(Wood)).toBeGreaterThan(0.95)
      expect(toneRatio(Wood)).toBeLessThan(1.05)
    }, 240_000)

    it('never darkens a pattern that averages above its middle tone', async () => {
      const { tones: { Pelt } } = await toneModels()
      // Most of a fur shows its color, here the lighter of its two tones: it averages about 1.5 times their middle.
      expect(Pelt).toMatchObject({ kind: 'fur', asked: ['#f0f0f0', '#202020'] })
      expect(toneRatio(Pelt)).toBeGreaterThan(1.3)
    }, 240_000)

    it('stops brightening a light pattern where its brightest texels reach 1: a light fur a little, a light stone not at all', async () => {
      const { tones: { Pale, Chalk }, clipped } = await toneModels()
      expect(Pale).toMatchObject({ kind: 'fur', asked: ['#f0f0f0'] })
      expect(Chalk).toMatchObject({ kind: 'stone', asked: ['#f0f0f0'] })
      // The fur's pattern alone averages about 0.55 of the color's luminance, and brightening by about 1.4 times takes
      // about 2 percent of its texels to the top of the range; the 1.8 times that would bring it to the color's
      // luminance would take a fifth of them there.
      expect(toneRatio(Pale)).toBeGreaterThan(0.65)
      expect(clipped.Pale).toBeLessThan(0.05)
      // More than 2 percent of the light stone's pattern is at 1 before any brightening, so it bakes at about 0.72 of
      // the color's luminance; the 1.3 times that would bring it to the color's luminance would take a sixth of its
      // texels to the top of the range.
      expect(toneRatio(Chalk)).toBeLessThan(0.75)
      expect(clipped.Plate).toBeLessThan(0.05)
    }, 240_000)

    it('stops brightening a saturated pattern where its brightest texels reach 1 in its largest channel', async () => {
      const { tones: { Red }, clipped } = await toneModels()
      expect(Red).toMatchObject({ kind: 'fur', asked: ['#ff3020'] })
      // The red fur's pattern alone averages about 0.53 of the color's luminance; brightening by about 1.34 times takes
      // the brightest 2 percent of its red channel to 1, so it bakes at about 0.7 of the color's luminance. The 1.89
      // times that would bring it to the color's luminance would take a quarter of its texels to the top of the range.
      expect(toneRatio(Red)).toBeGreaterThan(0.6)
      expect(toneRatio(Red)).toBeLessThan(0.8)
      expect(clipped.Glove).toBeLessThan(0.05)
    }, 240_000)

    it('leaves a pbr() set at the color of its maps, while it brightens the fur beside it', async () => {
      const { tones: { Panel, Fur } } = await toneModels()
      // The map's grey #808080 times the tint #c0a080, in linear light.
      expect(Panel).toMatchObject({ kind: 'pbr', asked: ['#c0a080'] })
      expect(channelDistance(Panel.baked, '#5f4e3d')).toBeLessThanOrEqual(1)
      // The fur's pattern alone averages about 0.65 of its middle tone.
      expect(toneRatio(Fur)).toBeGreaterThan(0.95)
    }, 240_000)

    it('lays tints over the brightened color: a full tint keeps the color it asked for, and a half tint meets the fur\'s tone halfway', async () => {
      const { tones: { Sooted, Smudged } } = await toneModels()
      expect(channelDistance(Sooted.baked, '#1e1612')).toBeLessThanOrEqual(1)
      const halfway = (luminance('#6e6258') + luminance('#1e1612')) / 2
      expect(luminance(Smudged.baked) / halfway).toBeGreaterThan(0.95)
      expect(luminance(Smudged.baked) / halfway).toBeLessThan(1.05)
    }, 240_000)

    it('gives each part the same color whether it has a material of its own or shares one, and keeps its piece tone either way', async () => {
      const { stones: { own, shared } } = await toneModels()
      for (const name of ['Stone', 'Block', 'Slab', 'Boulder'] as const) {
        expect(own[name] / shared[name]).toBeGreaterThan(0.98)
        expect(own[name] / shared[name]).toBeLessThan(1.02)
      }
      // Boulder's piece tone, 0.8, lightens the stone by about a fifth, and Stone's, 0.05, darkens it by about a quarter.
      expect(own.Boulder / own.Stone).toBeGreaterThan(1.4)
    }, 240_000)

    it('leaves the color of each part as it was when a wall of the same material joins the model', async () => {
      const { stones: { shared, walled } } = await toneModels()
      for (const name of ['Stone', 'Block', 'Slab', 'Boulder'] as const) {
        expect(walled[name] / shared[name]).toBeGreaterThan(0.98)
        expect(walled[name] / shared[name]).toBeLessThan(1.02)
      }
    }, 240_000)

    it('darkens creases by half by default', async () => {
      const { stacks: [[byDefault], [half], [threeQuarters]], ao } = await toneModels()
      expect(ao).toBe(0.5)
      expect(byDefault).toEqual(half)
      expect(luminance(threeQuarters.baked)).toBeLessThan(luminance(byDefault.baked) * 0.95)
    }, 240_000)

    /** A worker for one test, with request helpers; the caller closes it. */
    const open = async () => {
      const worker = await JsonLineWorker.start(await spec())
      const call = async (method: string, params: { [key: string]: JsonValue } = {}): Promise<JsonValue> =>
        await worker.request(method, params, { timeoutMs: 120_000 })
      const python = async (code: string): Promise<JsonValue> => PythonReply.parse(await call('execute_python', { code })).result
      return { worker, call, python }
    }

    it('clears the names that executed code defined when the scene is replaced, and tracks unsaved changes', async () => {
      const { worker, call, python } = await open()
      const dirty = async (): Promise<boolean> => SceneReply.parse(await call('scene_info')).dirty
      try {
        await call('new_scene', { empty: false })
        expect(await dirty()).toBe(false)
        // Parts of the scene that new_scene frees: reading them returned garbage, and writing crashed Blender.
        await python('render = bpy.context.scene.render\nverts = bpy.data.objects["Cube"].data.vertices\nco = verts[0].co\ndef helper():\n    return 42')
        expect(await dirty()).toBe(true)
        const blend = join(dataRoot, 'names', 'scene.blend')
        await call('save_blend', { path: blend })
        expect(await dirty()).toBe(false)
        await expect(call('new_scene', { empty: true })).resolves.toEqual({ empty: true, objects: [], cleared: ['co', 'helper', 'render', 'verts'], cleared_count: 4 })
        await expect(call('execute_python', { code: 'render.resolution_x = 1234' }))
          .resolves.toMatchObject({ error: { type: 'NameError', message: "name 'render' is not defined" } })
        await python('kept = 2')
        const broken = join(dataRoot, 'names', 'broken.blend')
        await writeFile(broken, 'not a blend file\n')
        await expect(call('open_blend', { path: broken })).rejects.toMatchObject({ code: 'WORKER_REMOTE', remoteType: 'RuntimeError' })
        await expect(python('result = kept')).resolves.toBe(2)
        await expect(call('open_blend', { path: blend })).resolves.toMatchObject({ file: blend, cleared: ['kept'], cleared_count: 1 })
        expect(await dirty()).toBe(false)

        // Undoing changes that a save wrote to the file leaves the scene unlike the file.
        await expect(call('checkpoint')).resolves.toEqual({ checkpoint: 1 })
        await python('bpy.context.scene.frame_end = 77')
        await call('save_blend')
        expect(await dirty()).toBe(false)
        await expect(call('undo')).resolves.toEqual({ checkpoint: 1 })
        expect(await dirty()).toBe(true)
        await expect(python('result = bpy.context.scene.frame_end')).resolves.toBe(250)
        await call('open_blend', { path: blend })

        // Blender keeps 32 undo steps, so 34 checkpoints push the opened state and checkpoint 1 out.
        for (let index = 1; index <= 34; index++) await call('checkpoint')
        const restored: JsonValue[] = []
        for (let index = 0; index < 33; index++) restored.push(await call('undo'))
        expect(restored).toEqual(Array.from({ length: 33 }, (_, index) => ({ checkpoint: 34 - index })))
        await expect(call('undo')).rejects.toMatchObject({
          code: 'WORKER_REMOTE',
          message: 'ValueError: undo: no earlier checkpoint is kept; the scene is at checkpoint 2, the oldest one left, because Blender keeps only its 32 most recent undo steps',
        })
        expect(await dirty()).toBe(true)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('exports the named objects with hidden and unselectable children and never reports an earlier file', async () => {
      const { worker, call, python } = await open()
      try {
        await call('new_scene', { empty: true })
        await python(`${TETRA}
hero = tetra('Hero')
tetra('Hero-col', hero).hide_set(True)
tetra('Locked', hero).hide_select = True
tetra('Unshown', hero).hide_viewport = True
eye = bpy.data.objects.new('Eye', bpy.data.cameras.new('Eye'))
bpy.context.scene.collection.objects.link(eye)
eye.parent = hero
fenced = bpy.data.collections.new('Fenced')
bpy.context.scene.collection.children.link(fenced)
fenced.hide_select = True
tetra('Fenced rock', None, fenced)
lone = bpy.data.objects.new('Lone camera', bpy.data.cameras.new('Lone camera'))
bpy.context.scene.collection.objects.link(lone)
bpy.context.view_layer.update()
`)
        const state = 'result = {o.name: [o.hide_get(), o.hide_viewport, o.hide_select, o.select_get()] for o in bpy.context.view_layer.objects}'
        const before = await python(state)
        const glb = join(dataRoot, 'exports', 'hero.glb')
        await expect(call('export_gltf', { path: glb, format: 'GLB', selection: ['Hero'] })).resolves.toMatchObject({ objects: 4 })
        expect(glbNodeNames(await readFile(glb)).toSorted()).toEqual(['Hero', 'Hero-col', 'Locked', 'Unshown'])
        await expect(python(state)).resolves.toEqual(before)
        await expect(call('export_gltf', { path: join(dataRoot, 'exports', 'fenced.glb'), format: 'GLB', selection: ['Fenced rock'] })).rejects.toMatchObject({
          code: 'WORKER_REMOTE', message: expect.stringContaining('Blender cannot select Fenced rock: a collection that holds them disables selection') as string,
        })
        const earlier = join(dataRoot, 'exports', 'lone.obj')
        await writeFile(earlier, 'o Earlier\n')
        await expect(call('export_file', { path: earlier, format: 'obj', selection: ['Lone camera'] })).rejects.toMatchObject({
          code: 'WORKER_REMOTE', message: expect.stringContaining(`Blender wrote no file at ${earlier}`) as string,
        })
        expect(existsSync(earlier)).toBe(false)
        const collider = join(dataRoot, 'exports', 'collider.obj')
        await expect(call('export_file', { path: collider, format: 'obj', selection: ['Hero-col'] })).resolves.toMatchObject({ path: collider })
        expect((await readFile(collider, 'utf8')).split('\n').filter(line => line.startsWith('o '))).toEqual(['o Hero-col'])
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('keeps the shape keys of an Armature-only mesh, names the meshes that applying modifiers strips, and exports only the current scene', async () => {
      const { worker, call, python } = await open()
      try {
        await call('new_scene', { empty: true })
        await python(`${TETRA}
face = tetra('Face')
face.shape_key_add(name='Basis')
face.shape_key_add(name='Smile').data[3].co.z = 1.5
rig = bpy.data.objects.new('Rig', bpy.data.armatures.new('Rig'))
bpy.context.scene.collection.objects.link(rig)
face.modifiers.new('Rig', 'ARMATURE').object = rig
bpy.data.scenes.new('Elsewhere').collection.objects.link(bpy.data.objects.new('Other scene empty', None))
camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
bpy.context.scene.collection.objects.link(camera)
camera.location = (4, -4, 3)
camera.rotation_euler = (1.1, 0, 0.8)
bpy.context.scene.camera = camera
`)
        const glb = join(dataRoot, 'exports', 'face.glb')
        await expect(call('export_gltf', { path: glb, format: 'GLB' })).resolves.toMatchObject({ applied_modifiers: false, shape_keys_dropped: [] })
        let bytes = await readFile(glb)
        expect(glbMorphTargets(bytes)).toBe(1)
        expect(glbNodeNames(bytes)).not.toContain('Other scene empty')

        await python("bpy.data.objects['Face'].modifiers.new('Bevel', 'BEVEL')")
        await expect(call('export_gltf', { path: glb, format: 'GLB' })).resolves.toMatchObject({ applied_modifiers: true, shape_keys_dropped: ['Face'] })
        bytes = await readFile(glb)
        expect(glbMorphTargets(bytes)).toBe(0)
        await expect(call('export_gltf', { path: glb, format: 'GLB', apply_modifiers: false })).resolves.toMatchObject({ applied_modifiers: false, shape_keys_dropped: [] })
        expect(glbMorphTargets(await readFile(glb))).toBe(1)

        const shot = join(dataRoot, 'renders', 'limited.png')
        await expect(call('render', { path: shot, width: 32, height: 32, engine: 'CYCLES', samples: 2, time_limit: 30 })).resolves.toMatchObject({ engine: 'CYCLES' })
        await expect(python('result = bpy.context.scene.cycles.time_limit')).resolves.toBe(0)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('frames previews on what renders, also when it is hidden in the viewport, and keeps the color management view', async () => {
      const { worker, call, python } = await open()
      const preview = async (name: string, objects?: string[]): Promise<z.infer<typeof PreviewReply>> => PreviewReply.parse(await call('render_preview', {
        path: join(dataRoot, 'framing', `${name}.png`), width: 64, height: 64, ...objects === undefined ? {} : { objects },
      }))
      try {
        await call('new_scene', { empty: true })
        await python(`${CUBE}
cube('Shown', (0, 0, 0))
cube('Unshown', (10, 0, 0)).hide_viewport = True
cube('Hidden', (0, 10, 0)).hide_set(True)
shelf = collection('Shelf')
cube('On shelf', (0, 0, 10), shelf)
shelf.hide_viewport = True
cube('Behind the eye', (-10, 0, 0), collection('Eye closed'))
bpy.context.view_layer.layer_collection.children['Eye closed'].hide_viewport = True
props = collection('Props')
cube('Prop', (0, -10, 0), props)
props.hide_render = True
view = bpy.context.scene.view_settings
view.view_transform = 'AgX'
view.look = 'AgX - Punchy'
`)
        const state = `result = [{o.name: [o.hide_viewport, o.hide_get(), o.hide_render] for o in bpy.context.view_layer.objects},
    [bpy.data.collections['Shelf'].hide_viewport, bpy.context.view_layer.layer_collection.children['Eye closed'].hide_viewport],
    [bpy.context.scene.view_settings.view_transform, bpy.context.scene.view_settings.look]]`
        const before = await python(state)
        // Every cube but the one in the collection that renders leave out.
        await expect(preview('scene')).resolves.toEqual({ objects: 5, framing: expect.objectContaining({ min: [-11, -1, -1], max: [11, 11, 11] }) as object })
        await expect(preview('unshown', ['Unshown'])).resolves.toMatchObject({ objects: 1, framing: { min: [9, -1, -1], max: [11, 1, 1] } })
        await expect(preview('on-shelf', ['On shelf'])).resolves.toMatchObject({ objects: 1, framing: { min: [-1, -1, 9], max: [1, 1, 11] } })
        await expect(preview('prop', ['Prop'])).resolves.toMatchObject({
          objects: 0,
          note: 'The preview cannot show Prop: no collection of the view layer that renders include holds them. Nothing renderable was found; the preview shows an empty view.',
        })
        await expect(call('render_preview', { path: join(dataRoot, 'framing', 'material.png'), width: 64, height: 64, shading: 'material' })).resolves.toMatchObject({ objects: 5 })
        await expect(python(state)).resolves.toEqual(before)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('returns large integers as text and bounds printed output and replies without losing the session', async () => {
      const { worker, call, python } = await open()
      try {
        await expect(python('result = [2**53 - 1, -(2**53 - 1), 2**53, -(10**30), 10**5000]'))
          .resolves.toEqual([9007199254740991, -9007199254740991, '9007199254740992', `-1${'0'.repeat(30)}`, '<integer of about 5001 digits>'])
        await expect(python('result = {"n": 10**400}')).resolves.toEqual({ n: `1${'0'.repeat(400)}` })
        const peak = 'import resource, sys\nresult = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)'
        const before = Number(await python(peak))
        const printed = PrintedReply.parse(await call('execute_python', { code: 'import time\nstop = time.time() + 2\nwhile time.time() < stop:\n    print("x" * 1000)\nprint("end")' }))
        expect(printed.output).toHaveLength(20_000)
        expect(printed.output).toMatch(/^x+\n[x\n]*\[\.\.\. \d+ characters omitted \.\.\.\]\n[x\n]+end\n$/)
        // Unbounded capture grew the worker by about 500 MB per second of printing.
        expect(Number(await python(peak)) - before).toBeLessThan(100 * 1024 * 1024)
        await python('big = bpy.data.objects.new("Big", None)\nbpy.context.scene.collection.objects.link(big)\nbig["text"] = "x" * (33 * 1024 * 1024)')
        const tooLong = /^ValueError: the request completed, but its reply is \d+ bytes of JSON, more than the 33554432 bytes/u
        await expect(call('object_info', { name: 'Big' })).rejects.toMatchObject({ code: 'WORKER_REMOTE', message: expect.stringMatching(tooLong) as string })
        await expect(call('execute_python', { code: 'raise ValueError("y" * (33 * 1024 * 1024))' }))
          .resolves.toMatchObject({ error: { type: 'ValueError', message: expect.stringMatching(/^y{9000,}\n\[\.\.\. \d+ characters omitted \.\.\.\]\ny{9000,}$/) as string } })
        await expect(python('result = "alive"')).resolves.toBe('alive')
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('cuts the output of eight threads that print at once as it cuts the same output from one thread', async () => {
      // A switch interval of 1 µs makes the threads switch inside the writes to the output stream.
      const code = `import sys, threading
line = 'x' * 49 + '\\n'
errors = []
start = threading.Barrier(8)
def run():
    try:
        start.wait()
        for _ in range(2500):
            print(line, end='')
    except Exception as error:
        errors.append(repr(error))
interval = sys.getswitchinterval()
sys.setswitchinterval(1e-6)
try:
    threads = [threading.Thread(target=run) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
finally:
    sys.setswitchinterval(interval)
result = errors`
      const { worker, call } = await open()
      try {
        const reply = await call('execute_python', { code })
        expect(PythonReply.parse(reply).result).toEqual([])
        const text = `${'x'.repeat(49)}\n`.repeat(8 * 2500)
        const keep = 20_000 - `\n[... ${String(text.length)} characters omitted ...]\n`.length
        const head = Math.floor(keep / 2)
        expect(PrintedReply.parse(reply).output).toBe(`${text.slice(0, head)}\n[... ${String(text.length - keep)} characters omitted ...]\n${text.slice(text.length - (keep - head))}`)
      } finally {
        await worker.close(3000)
      }
    }, 240_000)

    it('runs scripts in Blender processes of their own, on a .blend file and many at once, with their exit codes', async () => {
      const tools = await mkdtemp(join(tmpdir(), 'dsh-blender-e2e-scripts-'))
      onTestFinished(async () => { await rm(tools, { recursive: true, force: true }) })
      await mkdir(join(tools, 'out'))
      await writeFile(join(tools, 'helper.py'), 'VALUE = 42\n')
      await writeFile(join(tools, 'make.py'), [
        'import sys', 'import bpy',
        'bpy.ops.wm.read_factory_settings(use_empty=True)',
        'mesh = bpy.data.meshes.new("Hero")',
        'bpy.context.scene.collection.objects.link(bpy.data.objects.new("Hero", mesh))',
        'bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index("--") + 1])',
        'print("saved")', '',
      ].join('\n'))
      await writeFile(join(tools, 'clip.py'), [
        'import json, os, sys', 'import bpy', 'import helper', 'import wasd_addons',
        'args = sys.argv[sys.argv.index("--") + 1:]',
        'name = args[0]',
        'if name == "fail":', '    raise ValueError("no clip named fail")',
        'if name == "exit7":', '    sys.exit(7)',
        'data = {"args": args, "argv": sys.argv, "objects": sorted(o.name for o in bpy.data.objects), "file": bpy.data.filepath,',
        '        "cwd": os.getcwd(), "main": __name__, "helper": helper.VALUE, "addons": wasd_addons.enabled(),',
        '        "script": os.environ.get("WASD_BLENDER_SCRIPT"), "user": os.environ["BLENDER_USER_RESOURCES"]}',
        'with open(os.path.join(os.environ["WASD_OUTPUT_DIR"], name + ".json"), "w") as out:', '    json.dump(data, out)',
        'print("done", name)', '',
      ].join('\n'))
      const [command = '', ...rest] = await argv(dataRoot)
      const launch: ScriptLaunch = {
        backend: backend === 'app' ? 'app' : 'bpy', shipped: false, repair: '', argv: [command, ...rest], env: childEnvironment(process.env), notes: [],
        loadMs: 0, loaded: () => {},
      }
      const scripts = new BlenderScripts({ ...OPTIONS, backend, dataRoot }, { launch: async () => launch, machine: nodeMachine() })
      const blend = join(tools, 'out', 'hero.blend')
      const made = await scripts.run({
        script: join(tools, 'make.py'), runs: [{ args: [blend] }], timeoutMs: 120_000, callTimeoutMs: 240_000,
      }, new AbortController().signal)
      expect(made.runs[0]).toMatchObject({ status: 'finished', exitCode: 0, lastLine: 'saved' })
      expect(existsSync(blend)).toBe(true)

      const script = join(tools, 'clip.py')
      const report = await scripts.run({
        script, blend, timeoutMs: 120_000, callTimeoutMs: 240_000,
        runs: [{ args: ['walk', '--fps', '30'], name: 'walk' }, { args: ['run'] }, { args: ['fail'], name: 'fail' }, { args: ['exit7'] }],
      }, new AbortController().signal)
      expect(report.parallel).toBe(4)
      expect(report.runs.map(run => [run.status, run.exitCode])).toEqual([['finished', 0], ['finished', 0], ['failed', 1], ['failed', 7]])
      expect(report.runs[0]).toMatchObject({ lastLine: 'done walk', files: ['walk.json'], totalFiles: 1 })
      expect(report.runs[2]!.lastLine).toBe('ValueError: no clip named fail')
      const log = await readFile(join(report.runs[2]!.folder, 'output.log'), 'utf8')
      expect(log).toMatch(/Traceback \(most recent call last\):\n {2}File ".*clip\.py", line 8, in <module>\n/u)
      expect(log).not.toContain('wasd_blender_worker')
      const walk = JSON.parse(await readFile(join(report.runs[0]!.folder, 'files', 'walk.json'), 'utf8')) as Record<string, unknown>
      expect(walk).toEqual({
        args: ['walk', '--fps', '30'], argv: [script, '--', 'walk', '--fps', '30'], objects: ['Hero'], file: blend, cwd: await realpath(tools),
        main: '__main__', helper: 42, addons: [], script: null, user: join(report.runs[0]!.folder, 'blender-user'),
      })
      // Each run's Blender user folder goes with it.
      expect(existsSync(join(report.runs[0]!.folder, 'blender-user'))).toBe(false)
    }, 240_000)

    it('edits a clip, an image, and narration into an .mp4 with captions and sheets, and refuses narration longer than its scene', async () => {
      const media = join(dataRoot, 'edit-media')
      await mkdir(media, { recursive: true })
      // A two-second 320x180 clip and a still, rendered by Blender itself; a 1.5 s tone as the narration.
      await writeFile(join(media, 'make.py'), [
        'import os, sys', 'import bpy', 'out = sys.argv[sys.argv.index("--") + 1]',
        's = bpy.context.scene', 's.sequence_editor_create()', 'strips = s.sequence_editor.strips',
        'strips.new_effect("c", "COLOR", 1, 1, length=60).color = (0.2, 0.5, 0.3)',
        's.render.resolution_x, s.render.resolution_y, s.render.fps, s.frame_end = 320, 180, 30, 60',
        's.render.image_settings.media_type = "VIDEO"', 's.render.image_settings.file_format = "FFMPEG"',
        's.render.ffmpeg.format, s.render.ffmpeg.codec = "MPEG4", "H264"',
        's.render.filepath = os.path.join(out, "clip.mp4")', 'bpy.ops.render.render(animation=True)',
        's.render.image_settings.media_type = "IMAGE"', 's.render.image_settings.file_format = "PNG"',
        's.render.filepath = os.path.join(out, "still.png")', 'bpy.ops.render.render(write_still=True)', '',
      ].join('\n'))
      const rate = 48_000
      const samples = Buffer.alloc(rate * 1.5 * 2)
      for (let index = 0; index < rate * 1.5; index++) {
        samples.writeInt16LE(Math.round(Math.sin(index / rate * 2 * Math.PI * 220) * 8000), index * 2)
      }
      const header = Buffer.alloc(44)
      header.write('RIFF', 0); header.writeUInt32LE(36 + samples.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16)
      header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28)
      header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(samples.length, 40)
      await writeFile(join(media, 'voice.wav'), Buffer.concat([header, samples]))
      const [command = '', ...rest] = await argv(dataRoot)
      const launch: ScriptLaunch = {
        backend: backend === 'app' ? 'app' : 'bpy', shipped: false, repair: '', argv: [command, ...rest], env: childEnvironment(process.env), notes: [],
        loadMs: 0, loaded: () => {},
      }
      const scripts = new BlenderScripts({ ...OPTIONS, backend, dataRoot }, { launch: async () => launch, machine: nodeMachine() })
      const made = await scripts.run({ script: join(media, 'make.py'), runs: [{ args: [media] }], timeoutMs: 120_000, callTimeoutMs: 240_000 }, new AbortController().signal)
      expect(made.runs[0]).toMatchObject({ status: 'finished', exitCode: 0 })
      const limits = { requestTimeoutMs: 120_000, maxTimeoutMs: 240_000 }
      const dependencies = { call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot, ...limits }
      const tools = blenderTools(dependencies, scripts, OPTIONS, new SourceCopies(), new ModelHandOvers(dataRoot))
      const edit = tools.find(tool => tool.name === 'edit_video')!
      const output = join(media, 'episode', 'devlog.mp4')
      const scenes = [
        { shots: [{ color: '#10141c', seconds: 1.5 }], title: 'Devlog #1', subtitle: 'A test' },
        { shots: [{ file: join(media, 'clip.mp4') }, { file: join(media, 'still.png'), seconds: 1, zoom: 1.05 }], label: 'Clip', narration: join(media, 'voice.wav'), caption: 'A clip and a still.' },
      ]
      const result = await edit.run({ output, scenes, width: 640, height: 360 }, new AbortController().signal)
      expect(result.isError, result.text).toBeUndefined()
      expect(result.text).toMatch(/^Rendered .*devlog\.mp4 in [\d.]+ s: 0:04\.0 of 640x360 video at 30 fps, H\.264 and AAC/u)
      expect(result.images?.length).toBe(1)
      expect((await stat(output)).size).toBeGreaterThan(1000)
      expect(await readFile(join(media, 'episode', 'devlog.srt'), 'utf8')).toContain('A clip and a still.')
      const refused = await edit.run({ output, scenes: [{ shots: [{ color: '#000000', seconds: 1 }], narration: join(media, 'voice.wav') }], draft: true }, new AbortController().signal)
      expect(refused.isError).toBe(true)
      expect(refused.text).toMatch(/^Scene 1: its narration lasts 1\.5 s from 0\.3 s into the scene/u)
    }, 240_000)

    it('ends with the processes it started when the server dies, idle or during a request', async () => {
      for (const busy of [false, true]) {
        const { argv: [command = '', ...args], cwd, env } = await spec()
        const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], detached: true })
        const pid = child.pid!
        onTestFinished(() => { killGroup(pid) })
        const replies = child.stdio[3] as Readable
        let stderr = ''
        child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
        child.stdout.resume()
        await new Promise<void>((resolve) => { replies.once('data', () => { resolve() }) })
        if (busy) {
          // A call that never returns, and a process it starts, which must end with the worker; under uv, uv leads the group.
          // The child runs with -B as the worker does, so it writes no bytecode into the runtime the next test checks.
          const started = leadsGroup ? 'import subprocess\nsubprocess.Popen([sys.executable, "-B", "-c", "import time; time.sleep(300)"])\n' : ''
          const code = `import sys, time\n${started}sys.__stderr__.write("busy\\n")\nsys.__stderr__.flush()\nwhile True:\n    time.sleep(0.05)`
          child.stdin.write(`${JSON.stringify({ id: 1, method: 'execute_python', params: { code } })}\n`)
          await vi.waitFor(() => { expect(stderr).toContain('busy\n') }, { timeout: 60_000 })
        }
        // The server dies: every pipe end it held closes.
        for (const pipe of [child.stdin, child.stdout, child.stderr, replies]) pipe.destroy()
        await vi.waitFor(() => { expect(groupAlive(pid)).toBe(false) }, { timeout: 15_000, interval: 100 })
      }
    }, 240_000)
  })
}

describe.skipIf(!bpyCached)('bpy module worker', () => {
  suite(`bpy ${BPY_VERSION} through uv`, {
    argv: async () => [...uvRun(uv!), '-u', WORKER], serverWiring: false, leadsGroup: false, backend: 'bpy', runtime: 'bpy module',
  })
})

describe.skipIf(shipped?.bpy !== BPY_VERSION)('shipped bpy runtime worker', () => {
  let before = new Map<string, string>()
  beforeAll(async () => { before = await treeState(shipped!.directory) })

  suite(`bpy ${BPY_VERSION} that WASD Engine ships`, {
    argv: async dataRoot => (await resolveWorkerLaunch({ ...OPTIONS, backend: 'bpy', dataRoot }, WORKER, BUNDLED_ROOT, host, new AbortController().signal)).argv,
    serverWiring: true,
    leadsGroup: true,
    backend: 'bpy',
    runtime: 'the bpy module that WASD Engine ships',
  })

  it('hands the Python processes that executed code starts the environment that keeps them from writing bytecode', async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'dsh-blender-e2e-'))
    onTestFinished(async () => { await rm(dataRoot, { recursive: true, force: true }) })
    const launch = await resolveWorkerLaunch({ ...OPTIONS, backend: 'bpy', dataRoot }, WORKER, BUNDLED_ROOT, host, new AbortController().signal)
    const worker = await JsonLineWorker.start({
      argv: launch.argv, cwd: dataRoot, env: launch.env, readyTimeoutMs: 120_000, logTailBytes: 64 * 1024,
    })
    try {
      // A child that runs to its end and imports modules the worker never compiled; the next test finds no bytecode.
      const code = 'import subprocess, sys\nresult = subprocess.run([sys.executable, "-c", "import json, linecache, encodings.idna"]).returncode'
      await expect(worker.request('execute_python', { code }, { timeoutMs: 120_000 })).resolves.toMatchObject({ result: 0 })
    } finally {
      await worker.close(3000)
    }
  }, 240_000)

  it('leaves every file and folder of the runtime as it found them', async () => {
    expect(await treeState(shipped!.directory)).toEqual(before)
  })
})

describe.skipIf(blender === undefined)('Blender app worker', () => {
  suite('Blender --background', {
    argv: async dataRoot => (await resolveWorkerLaunch({ ...OPTIONS, dataRoot }, WORKER, BUNDLED_ROOT, host, new AbortController().signal))
      .argv,
    serverWiring: true,
    leadsGroup: true,
    backend: 'app',
    runtime: 'Blender app',
  })
})

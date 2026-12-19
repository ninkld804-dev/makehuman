/** Blender tool argument bounds, worker request mapping, reply validation, and result text. */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AGENT_IMAGE_MAX_BYTES, AGENT_IMAGE_MAX_EDGE, WorkerReplyError } from '@deepseek-ai/dsh-app-mcp'
import type { AppToolDependencies, JsonObject } from '@deepseek-ai/dsh-app-mcp'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { ModelHandOvers } from '../src/model-uploads.ts'
import { SourceCopies } from '../src/models.ts'
import type { ScriptCall, ScriptCallReport, ScriptRunReport } from '../src/scripts.ts'
import { OBJECT_LIST_LIMIT, RENDER_MAX_EDGE, blenderTools, formatScriptCall, renderSamplingSeconds } from '../src/tools.ts'

type Reply = JsonValue | ((params: JsonObject) => JsonValue | Promise<JsonValue>)

interface Call { method: string; params: JsonObject; options: { readonly signal: AbortSignal; readonly timeoutMs?: number } }

let dataRoot = ''
beforeAll(async () => { dataRoot = await mkdtemp(join(tmpdir(), 'dsh-blender-tools-')) })
afterAll(async () => { await rm(dataRoot, { recursive: true, force: true }) })

const signal = new AbortController().signal
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Script runs that record each call and answer with `report`, or fail without one. */
function scriptRuns(report?: (call: ScriptCall) => ScriptCallReport) {
  const calls: ScriptCall[] = []
  const run = async (call: ScriptCall): Promise<ScriptCallReport> => {
    calls.push(call)
    if (report === undefined) throw new Error('no script runs in this spec')
    return report(call)
  }
  return {
    calls,
    run,
    runAndRead: async <T>(call: ScriptCall, _signal: AbortSignal, read: (report: ScriptCallReport) => Promise<T>): Promise<T> =>
      await read(await run(call)),
  }
}

/** The size of the `execute_python` preview that the plugin's Config gives by default. */
const PREVIEW = {
  executePreviewEdge: 512, executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
  modelUploads: false,
}

function harness(replies: Record<string, Reply>, notes: string[] = [], scripts = scriptRuns(), running = true, preview = PREVIEW) {
  const calls: Call[] = []
  const stops: AbortSignal[] = []
  const dependencies: AppToolDependencies = {
    async call(method, params, options) {
      calls.push({ method, params, options })
      const reply = replies[method]
      if (reply === undefined) throw new Error(`no reply for ${method}`)
      return typeof reply === 'function' ? await reply(params) : reply
    },
    takeNotes: () => notes.splice(0),
    async stopWorker(stopSignal) {
      stops.push(stopSignal)
      return running
    },
    dataRoot,
    requestTimeoutMs: 600_000,
    maxTimeoutMs: 900_000,
  }
  const handOvers = new ModelHandOvers(dataRoot)
  const tools = new Map(blenderTools(dependencies, scripts, preview, new SourceCopies(), handOvers).map(tool => [tool.name, tool]))
  const tool = (name: string) => {
    const found = tools.get(name)
    if (found === undefined) throw new Error(`missing tool ${name}`)
    return found
  }
  return {
    calls,
    stops,
    schema: (name: string) => z.object(tool(name).input),
    run: async (name: string, args: Record<string, unknown> = {}) => await tool(name).run(args, signal),
  }
}

function text(value: JsonValue | undefined): string {
  if (typeof value !== 'string') throw new Error(`expected a string parameter, got ${JSON.stringify(value)}`)
  return value
}

async function writeImage(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, PNG)
}

const image = (path: string, mime = 'image/png', width = 768, height = 768): JsonValue => ({ path, mime_type: mime, width, height })

describe('tool set', () => {
  it('lists the Blender tools in a stable order with titles and descriptions', () => {
    const tools = blenderTools({
      call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot: '/data', requestTimeoutMs: 1000, maxTimeoutMs: 1000,
    }, scriptRuns(), PREVIEW, new SourceCopies(), new ModelHandOvers('/data'))
    expect(tools.map(tool => tool.name)).toEqual([
      'build_models', 'scene_info', 'object_info', 'execute_python', 'new_scene', 'open_blend', 'save_blend', 'import_file',
      'export_gltf', 'export_file', 'render_preview', 'render', 'python_api', 'run_script', 'edit_video', 'checkpoint', 'undo',
      'close_session',
    ])
    for (const tool of tools) {
      expect(tool.title).toMatch(/^[A-Z.]/)
      expect(tool.description.length).toBeGreaterThan(40)
    }
  })
})

describe('argument bounds', () => {
  const { schema } = harness({})

  it('requires absolute paths and bounded names', () => {
    expect(schema('open_blend').safeParse({ path: 'scene.blend' }).success).toBe(false)
    expect(schema('open_blend').safeParse({ path: '/work/scene.blend' }).success).toBe(true)
    expect(schema('save_blend').safeParse({}).success).toBe(true)
    expect(schema('object_info').safeParse({ name: '' }).success).toBe(false)
    expect(schema('object_info').safeParse({ name: 'x'.repeat(256) }).success).toBe(false)
    expect(schema('python_api').safeParse({ identifier: 'b'.repeat(301) }).success).toBe(false)
  })

  it('caps object lists', () => {
    const names = (count: number) => Array.from({ length: count }, (_, index) => `Object ${String(index)}`)
    expect(schema('export_gltf').safeParse({ path: '/a.glb', selection: [] }).success).toBe(false)
    expect(schema('export_gltf').safeParse({ path: '/a.glb', selection: names(OBJECT_LIST_LIMIT) }).success).toBe(true)
    expect(schema('export_gltf').safeParse({ path: '/a.glb', selection: names(OBJECT_LIST_LIMIT + 1) }).success).toBe(false)
    expect(schema('render_preview').safeParse({ objects: names(OBJECT_LIST_LIMIT + 1) }).success).toBe(false)
  })

  it('caps image sizes and render settings', () => {
    expect(schema('render_preview').safeParse({ width: AGENT_IMAGE_MAX_EDGE, height: 64 }).success).toBe(true)
    expect(schema('render_preview').safeParse({ width: AGENT_IMAGE_MAX_EDGE + 1 }).success).toBe(false)
    expect(schema('render_preview').safeParse({ height: 63 }).success).toBe(false)
    expect(schema('render').safeParse({ width: RENDER_MAX_EDGE, height: RENDER_MAX_EDGE, samples: 4096 }).success).toBe(true)
    expect(schema('render').safeParse({ width: RENDER_MAX_EDGE + 1 }).success).toBe(false)
    expect(schema('render').safeParse({ samples: 0 }).success).toBe(false)
    expect(schema('render').safeParse({ engine: 'OPENGL' }).success).toBe(false)
  })

  it('bounds execute_python code and timeouts by the tool call budget', () => {
    expect(schema('execute_python').safeParse({ code: '' }).success).toBe(false)
    expect(schema('execute_python').safeParse({ code: 'x = 1', timeout_seconds: 900 }).success).toBe(true)
    expect(schema('execute_python').safeParse({ code: 'x = 1', timeout_seconds: 901 }).success).toBe(false)
    expect(schema('execute_python').safeParse({ code: 'x = 1', timeout_seconds: 1.5 }).success).toBe(false)
    expect(schema('execute_python').safeParse({ code: 'x = 1', timeout_seconds: 0 }).success).toBe(false)
  })
})

describe('inspection tools', () => {
  it('returns scene and object JSON and prepends pending setup notes once', async () => {
    const scene = { file: null, objects: [{ name: 'Cube', type: 'MESH' }] }
    const notes = ['Blender 5.2.3 started (bpy module, Python 3.13.16) with its default scene.']
    const { calls, run } = harness({ scene_info: scene, object_info: { name: 'Cube' } }, notes)
    await expect(run('scene_info')).resolves.toEqual({ text: `${notes[0]!}\n\n${JSON.stringify(scene)}` })
    await expect(run('object_info', { name: 'Cube' })).resolves.toEqual({ text: '{"name":"Cube"}' })
    expect(calls).toEqual([
      { method: 'scene_info', params: {}, options: { signal } },
      { method: 'object_info', params: { name: 'Cube' }, options: { signal } },
    ])
  })

  it('returns API documentation text', async () => {
    const { calls, run } = harness({ python_api: { identifier: 'bpy.types.Object', kind: 'struct', text: 'bpy.types.Object (subclass of bpy.types.ID)', truncated: false } })
    await expect(run('python_api', { identifier: 'bpy.types.Object' })).resolves.toEqual({ text: 'bpy.types.Object (subclass of bpy.types.ID)' })
    expect(calls[0]!.params).toEqual({ identifier: 'bpy.types.Object' })
  })
})

describe('execute_python', () => {
  it('sends the code with the default or requested timeout and formats result and output', async () => {
    const { calls, run } = harness({ execute_python: { result: { cubes: 2 }, output: 'hello\n', seconds: 0.01 } })
    await expect(run('execute_python', { code: 'print("hello")' })).resolves.toEqual({ text: 'result: {"cubes":2}\n\noutput:\nhello\n', isError: false })
    await run('execute_python', { code: 'x = 1', timeout_seconds: 5 })
    expect(calls.map(call => [call.params, call.options])).toEqual([
      [{ code: 'print("hello")' }, { signal }],
      [{ code: 'x = 1' }, { signal, timeoutMs: 5000 }],
    ])
  })

  it('fails with the traceback first when the code raised', async () => {
    const traceback = 'Traceback (most recent call last):\n  File "<execute_python #1>", line 1\nValueError: boom\n'
    const { run } = harness({ execute_python: { result: null, output: 'partial\n', seconds: 0, error: { type: 'ValueError', message: 'boom', traceback } } })
    await expect(run('execute_python', { code: 'raise ValueError("boom")' }))
      .resolves.toEqual({ text: `${traceback.trim()}\n\noutput:\npartial\n`, isError: true, failure: 'SCRIPT_ERROR' })
    const bare = harness({ execute_python: { result: null, output: '', seconds: null, error: { type: 'SystemExit', message: '3', traceback: '' } } })
    await expect(bare.run('execute_python', { code: 'raise SystemExit(3)' })).resolves.toEqual({ text: 'SystemExit: 3', isError: true, failure: 'SCRIPT_ERROR' })
  })

  it('says when the code returned nothing and rejects malformed replies', async () => {
    const { run } = harness({ execute_python: { result: null, output: '', seconds: 0 } })
    await expect(run('execute_python', { code: 'pass' })).resolves.toEqual({ text: 'Done. The code assigned no result and printed nothing.', isError: false })
    const broken = harness({ execute_python: { output: 3 } })
    const failure = broken.run('execute_python', { code: 'pass' })
    await expect(failure).rejects.toBeInstanceOf(WorkerReplyError)
    await expect(failure).rejects.toThrow(/^The Blender worker sent an unexpected execute_python reply[\s\S]*output/)
  })
})

describe('scene file tools', () => {
  it('starts empty scenes by default, lists default objects, and names the execute_python names that went away', async () => {
    const { calls, run } = harness({
      new_scene: params => ({
        empty: params.empty ?? null, objects: params.empty === true ? [] : ['Cube', 'Light', 'Camera'],
        cleared: params.empty === true ? [] : ['render', 'verts'], cleared_count: params.empty === true ? 0 : 2,
      }),
    })
    await expect(run('new_scene')).resolves.toEqual({ text: 'Started a new empty scene.' })
    await expect(run('new_scene', { empty: false }))
      .resolves.toEqual({ text: 'Started a new scene with Cube, Light, Camera. The names that execute_python had defined are gone: render, verts.' })
    expect(calls.map(call => call.params)).toEqual([{ empty: true }, { empty: false }])
  })

  it('opens .blend files and summarizes long object and name lists', async () => {
    const objects = Array.from({ length: 60 }, (_, index) => `Rock.${String(index).padStart(3, '0')}`)
    const names = Array.from({ length: 60 }, (_, index) => `name${String(index)}`)
    const { run } = harness({
      open_blend: params => params.path === '/w/one.blend'
        ? { file: '/w/one.blend', scene: 'Scene', scenes: ['Scene'], objects: ['Cube'], object_count: 1, cleared: [], cleared_count: 0 }
        : { file: '/w/many.blend', scene: 'Level', scenes: ['Level', 'Menu'], objects, object_count: 400, cleared: names, cleared_count: 70 },
    })
    await expect(run('open_blend', { path: '/w/one.blend' })).resolves.toEqual({ text: 'Opened /w/one.blend. Scene "Scene" has 1 objects: Cube.' })
    const many = await run('open_blend', { path: '/w/many.blend' })
    expect(many.text).toBe(`Opened /w/many.blend. Scene "Level" (scenes: Level, Menu) has 400 objects: ${objects.slice(0, 50).join(', ')} and 350 more.`
      + ` The names that execute_python had defined are gone: ${names.slice(0, 50).join(', ')} and 20 more.`)
  })

  it('rejects a scene reply without the cleared names', async () => {
    const { run } = harness({ new_scene: { empty: true, objects: [] } })
    await expect(run('new_scene')).rejects.toThrow(/^The Blender worker sent an unexpected new_scene reply[\s\S]*cleared/)
  })

  it('saves to the current file or a new path with a readable size', async () => {
    const sizes: Record<string, number> = { '/w/a.blend': 512, '/w/b.blend': 2048, '/w/c.blend': 5 * 1024 * 1024 }
    const { calls, run } = harness({ save_blend: params => ({ path: typeof params.path === 'string' ? params.path : '/w/a.blend', bytes: sizes[typeof params.path === 'string' ? params.path : '/w/a.blend']! }) })
    await expect(run('save_blend')).resolves.toEqual({ text: 'Saved /w/a.blend (512 bytes).' })
    await expect(run('save_blend', { path: '/w/b.blend' })).resolves.toEqual({ text: 'Saved /w/b.blend (2.0 KiB).' })
    await expect(run('save_blend', { path: '/w/c.blend' })).resolves.toEqual({ text: 'Saved /w/c.blend (5.0 MiB).' })
    expect(calls.map(call => call.params)).toEqual([{}, { path: '/w/b.blend' }, { path: '/w/c.blend' }])
  })

  it('imports files and names the new objects', async () => {
    const { run } = harness({ import_file: params => params.path === '/w/empty.obj' ? { objects: [], count: 0, omitted: 0 } : { objects: ['Tree', 'Leaves'], count: 2, omitted: 0 } })
    await expect(run('import_file', { path: '/w/tree.glb' })).resolves.toEqual({ text: 'Imported 2 objects: Tree, Leaves.' })
    await expect(run('import_file', { path: '/w/empty.obj' })).resolves.toEqual({ text: 'Imported /w/empty.obj, which added no objects.' })
  })

  it('saves checkpoints and reports what undo restored', async () => {
    let restored = 2
    const { calls, run } = harness({ checkpoint: { checkpoint: 3 }, undo: () => ({ checkpoint: restored-- }) })
    await expect(run('checkpoint')).resolves.toEqual({ text: 'Saved checkpoint 3; undo returns the scene to this state.' })
    await expect(run('undo')).resolves.toEqual({ text: 'Restored the scene to checkpoint 2. Look objects up by name again; Python references from before the undo may be invalid.' })
    await run('undo')
    await expect(run('undo')).resolves.toMatchObject({ text: expect.stringContaining('Restored the scene to the state it was opened or created in.') as string })
    expect(calls.map(call => call.params)).toEqual([{}, {}, {}, {}])
  })

  it('closes the session by stopping its worker, which frees it for another agent, and calls no worker method', async () => {
    const running = harness({}, ['Blender 5.2.3 started (bpy module, Python 3.13.16) with its default scene.'])
    await expect(running.run('close_session')).resolves.toEqual({
      text: 'Blender quit, so another agent can start one. A later call starts a fresh Blender with its default scene.',
    })
    expect(running.stops).toEqual([signal])
    expect(running.calls).toEqual([])
    const idle = harness({}, [], scriptRuns(), false)
    await expect(idle.run('close_session')).resolves.toEqual({
      text: 'Blender was not running, so nothing closed. A later call starts a fresh Blender with its default scene.',
    })
    expect(idle.stops).toEqual([signal])
  })
})

describe('export tools', () => {
  it('exports glTF with explicit defaults chosen from the extension, leaving apply_modifiers to the worker', async () => {
    const { calls, run } = harness({
      export_gltf: params => ({
        path: params.path ?? '', format: params.format ?? 'GLB', bytes: 4096, objects: 3,
        files: params.format === 'GLB' ? [params.path ?? ''] : ['/g/a.gltf', '/g/a.bin'],
        applied_modifiers: params.apply_modifiers ?? false, shape_keys_dropped: [],
      }),
    })
    await expect(run('export_gltf', { path: '/g/a.GLB' })).resolves.toEqual({ text: 'Exported 3 objects to /g/a.GLB (GLB, 4.0 KiB).' })
    await expect(run('export_gltf', { path: '/g/a.gltf', selection: ['Hero'], apply_modifiers: false, animations: false }))
      .resolves.toEqual({ text: 'Exported 3 objects to /g/a.gltf (GLTF_SEPARATE, 4.0 KiB). Files: /g/a.gltf, /g/a.bin.' })
    await run('export_gltf', { path: '/g/b.glb', format: 'GLTF_SEPARATE' })
    expect(calls.map(call => call.params)).toEqual([
      { path: '/g/a.GLB', animations: true, format: 'GLB' },
      { path: '/g/a.gltf', apply_modifiers: false, animations: false, format: 'GLTF_SEPARATE', selection: ['Hero'] },
      { path: '/g/b.glb', animations: true, format: 'GLTF_SEPARATE' },
    ])
  })

  it('says which meshes lost their shape keys to applied modifiers', async () => {
    const { run } = harness({
      export_gltf: { path: '/g/hero.glb', format: 'GLB', bytes: 2048, objects: 2, files: ['/g/hero.glb'], applied_modifiers: true, shape_keys_dropped: ['Face'] },
    })
    await expect(run('export_gltf', { path: '/g/hero.glb' })).resolves.toEqual({
      text: 'Exported 2 objects to /g/hero.glb (GLB, 2.0 KiB). Applying modifiers dropped the shape keys of Face; '
        + 'export with apply_modifiers false to keep them.',
    })
  })

  it('exports other formats with an optional selection', async () => {
    const { calls, run } = harness({ export_file: params => ({ path: params.path ?? '', format: params.format ?? '', bytes: 100 }) })
    await expect(run('export_file', { path: '/e/a.fbx', format: 'fbx' })).resolves.toEqual({ text: 'Exported FBX to /e/a.fbx (100 bytes).' })
    await run('export_file', { path: '/e/a.stl', format: 'stl', selection: ['Part'] })
    expect(calls.map(call => call.params)).toEqual([{ path: '/e/a.fbx', format: 'fbx' }, { path: '/e/a.stl', format: 'stl', selection: ['Part'] }])
  })
})

describe('render_preview', () => {
  const framing = { center: [0, 0, 0.5], size: [2, 2, 1], ortho_scale: 3.1, min: [-1, -1, 0], max: [1, 1, null] }

  it('renders into a private preview file, returns its bytes, and deletes it', async () => {
    let written = ''
    const { calls, run } = harness({
      render_preview: async (params) => {
        written = text(params.path)
        await writeImage(written)
        return { path: written, width: 640, height: 480, views: ['front'], shading: 'material', objects: 2, framing, seconds: 0.2, image: image(written, 'image/png', 640, 480) }
      },
    }, ['first note'])
    const result = await run('render_preview', { width: 640, height: 480, view: 'front', shading: 'material', objects: ['Crate'] })
    expect(result).toEqual({
      text: 'first note\n\nRendered a 640x480 material preview (front view) of 2 objects. World bounds (-1, -1, 0) to (1, 1, n/a), size (2, 2, 1).',
      images: [{ data: expect.any(Uint8Array) as Uint8Array, mimeType: 'image/png' }],
    })
    expect([...result.images![0]!.data!]).toEqual([...PNG])
    expect(written).toMatch(new RegExp(`^${join(dataRoot, 'previews')}/[0-9a-f-]{36}\\.png$`))
    expect(calls[0]!.params).toEqual({
      path: written, width: 640, height: 480, view: 'front', shading: 'material', objects: ['Crate'],
      agent_image: { stem: written.replace(/\.png$/, '-agent'), max_edge: AGENT_IMAGE_MAX_EDGE, max_bytes: AGENT_IMAGE_MAX_BYTES },
    })
    expect(existsSync(written)).toBe(false)
  })

  it('uses defaults, shows a downscaled agent copy, and appends the worker note', async () => {
    const paths: string[] = []
    const { calls, run } = harness({
      render_preview: async (params) => {
        const stem = (params.agent_image as { stem: string }).stem
        paths.push(text(params.path), `${stem}.jpg`)
        await writeImage(text(params.path))
        await writeImage(`${stem}.jpg`)
        return { path: params.path ?? '', width: 768, height: 768, views: ['iso'], shading: 'solid', objects: 0, framing, seconds: 0.1, image: image(`${stem}.jpg`, 'image/jpeg', 512, 512), note: 'Nothing renderable was found.' }
      },
    })
    const result = await run('render_preview')
    expect(result.text).toBe('Rendered a 768x768 solid preview (iso view) of 0 objects. World bounds (-1, -1, 0) to (1, 1, n/a), size (2, 2, 1). Nothing renderable was found.')
    expect(result.images).toEqual([{ data: expect.any(Uint8Array) as Uint8Array, mimeType: 'image/jpeg' }])
    expect(calls[0]!.params).toMatchObject({ width: 768, height: 768, view: 'iso', shading: 'solid' })
    expect(calls[0]!.params).not.toHaveProperty('objects')
    expect(paths.map(path => existsSync(path))).toEqual([false, false])
  })

  it('refuses an image path it did not request and still cleans up', async () => {
    const stray = join(dataRoot, 'stray.png')
    await writeImage(stray)
    let written = ''
    const { run } = harness({
      render_preview: async (params) => {
        written = text(params.path)
        await writeImage(written)
        return { path: written, width: 64, height: 64, views: ['top'], shading: 'solid', objects: 1, framing, seconds: 0, image: image(stray) }
      },
    })
    await expect(run('render_preview', { width: 64, height: 64 })).rejects.toThrow(`returned an image outside the requested files: ${stray}`)
    expect(existsSync(written)).toBe(false)
    expect(existsSync(stray)).toBe(true)
  })

  it('asks for several views on one image and names them in the order they are tiled', async () => {
    const { calls, run } = harness({
      render_preview: async (params) => {
        await writeImage(text(params.path))
        return { path: params.path ?? '', width: 512, height: 512, views: params.views ?? [], shading: 'solid', objects: 3, framing, seconds: 0.4, image: image(text(params.path), 'image/png', 1028, 1028) }
      },
    })
    const result = await run('render_preview', { width: 512, height: 512, views: ['front', 'right', 'top', 'iso'] })
    expect(result.text).toBe('Rendered a solid preview of 3 objects in 4 views of 512x512, left to right and top to bottom: front, right, top, iso. '
      + 'World bounds (-1, -1, 0) to (1, 1, n/a), size (2, 2, 1).')
    expect(result.images).toHaveLength(1)
    expect(calls[0]!.params).toMatchObject({ views: ['front', 'right', 'top', 'iso'] })
    expect(calls[0]!.params).not.toHaveProperty('view')
  })

  it('refuses view and views together and a repeated view, before asking the worker', async () => {
    const { calls, run, schema } = harness({})
    await expect(run('render_preview', { view: 'top', views: ['front'] })).rejects.toThrow('Pass view or views, not both.')
    expect(schema('render_preview').safeParse({ views: ['front', 'front'] }).success).toBe(false)
    expect(schema('render_preview').safeParse({ views: [] }).success).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('execute_python preview', () => {
  const framing = { center: [0, 0, 0.5], size: [2, 2, 1], ortho_scale: 3.1, min: [-1, -1, 0], max: [1, 1, 1] }
  const previewReply = async (params: JsonObject): Promise<JsonValue> => {
    await writeImage(text(params.path))
    return { path: params.path ?? '', width: params.width ?? 0, height: params.height ?? 0, views: params.views ?? [params.view ?? 'iso'], shading: params.shading ?? 'solid', objects: 1, framing, seconds: 0.1, image: image(text(params.path)) }
  }

  it('runs the code, then renders the preview it asks for, in one result', async () => {
    const { calls, run } = harness({ execute_python: { result: null, output: 'built\n', seconds: 0.2 }, render_preview: previewReply })
    const result = await run('execute_python', { code: 'build()', preview: { views: ['front', 'iso'], shading: 'material' } })
    expect(result.text).toBe('output:\nbuilt\n\nRendered a material preview of 1 objects in 2 views of 512x512, left to right and top to bottom: front, iso. '
      + 'World bounds (-1, -1, 0) to (1, 1, 1), size (2, 2, 1).')
    expect(result.isError).toBe(false)
    expect(result.images).toEqual([{ data: expect.any(Uint8Array) as Uint8Array, mimeType: 'image/png' }])
    expect(calls.map(call => call.method)).toEqual(['execute_python', 'render_preview'])
    expect(calls[0]!.params).toEqual({ code: 'build()' })
    // Previews come with many calls and stay in the agent's context, so they are smaller than render_preview's.
    expect(calls[1]!.params).toMatchObject({ views: ['front', 'iso'], shading: 'material', width: 512, height: 512, agent_image: { max_edge: 768 } })
  })

  it('renders the preview at the configured size, which its parameter names', async () => {
    const { calls, run, schema } = harness({ execute_python: { result: null, output: '', seconds: 0 }, render_preview: previewReply }, [], scriptRuns(), true, {
      ...PREVIEW, executePreviewEdge: 256, executePreviewMaxEdge: 400,
    })
    expect(z.globalRegistry.get(schema('execute_python').shape.preview!)?.description)
      .toBe('A small preview after the code, as render_preview renders it, at 256 pixels a view in an image at most 400 pixels a side; true or {} '
        + 'renders the iso solid preview. For a closer look, call render_preview.')
    await run('execute_python', { code: 'build()', preview: { views: ['front', 'iso'] } })
    expect(calls[1]!.params).toMatchObject({ views: ['front', 'iso'], width: 256, height: 256, agent_image: { max_edge: 400 } })
  })

  it('renders the default preview for an empty preview or true, and none for false, after an exception, or without preview', async () => {
    const { calls, run, schema } = harness({ execute_python: { result: 1, output: '', seconds: 0 }, render_preview: previewReply })
    for (const preview of [{}, true, false]) expect(schema('execute_python').safeParse({ code: 'result = 1', preview }).success).toBe(true)
    expect(schema('execute_python').safeParse({ code: 'result = 1', preview: 'iso' }).success).toBe(false)
    await expect(run('execute_python', { code: 'result = 1', preview: {} })).resolves.toMatchObject({ text: expect.stringContaining('(iso view)') as string })
    expect(calls[1]!.params).toMatchObject({ view: 'iso', shading: 'solid' })
    await expect(run('execute_python', { code: 'result = 1', preview: true })).resolves.toMatchObject({ text: expect.stringContaining('(iso view)') as string })
    // Each preview writes its own file, so the two requests differ only in their paths.
    const withoutPaths = (params: JsonObject): JsonObject => ({ ...params, path: '', agent_image: { ...params.agent_image as JsonObject, stem: '' } })
    expect(withoutPaths(calls[3]!.params)).toEqual(withoutPaths(calls[1]!.params))
    await expect(run('execute_python', { code: 'result = 1', preview: false })).resolves.toEqual({ text: 'result: 1', isError: false })
    expect(calls.map(call => call.method)).toEqual(['execute_python', 'render_preview', 'execute_python', 'render_preview', 'execute_python'])
    await expect(run('execute_python', { code: 'result = 1' })).resolves.toEqual({ text: 'result: 1', isError: false })
    const traceback = 'Traceback (most recent call last):\nValueError: boom\n'
    const failing = harness({ execute_python: { result: null, output: '', seconds: 0, error: { type: 'ValueError', message: 'boom', traceback } }, render_preview: previewReply })
    await expect(failing.run('execute_python', { code: 'raise ValueError("boom")', preview: {} })).resolves.toEqual({ text: traceback.trim(), isError: true, failure: 'SCRIPT_ERROR' })
    expect(failing.calls.map(call => call.method)).toEqual(['execute_python'])
  })

  it('keeps the code\'s result when the preview fails, and says why', async () => {
    const { run } = harness({ execute_python: { result: null, output: 'built\n', seconds: 0 }, render_preview: () => { throw new Error('no object named \'Crate\'') } })
    await expect(run('execute_python', { code: 'build()', preview: { objects: ['Crate'] } })).resolves.toEqual({
      text: 'output:\nbuilt\n\nThe code ran, but the preview failed: no object named \'Crate\'',
      isError: false,
    })
  })
})

describe('render', () => {
  it('renders to a new file under the data folder by default and keeps it', async () => {
    let written = ''
    const { calls, run } = harness({
      render: async (params) => {
        written = text(params.path)
        await writeImage(written)
        return { path: written, width: 1920, height: 1080, engine: 'BLENDER_EEVEE', camera: 'Camera', seconds: 1.5, image: image(written, 'image/png', 1920, 1080) }
      },
    })
    const result = await run('render')
    expect(written).toMatch(new RegExp(`^${join(dataRoot, 'renders')}/\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z-[0-9a-f]{8}\\.png$`))
    expect(result.text).toBe(`Rendered 1920x1080 with BLENDER_EEVEE from camera "Camera" in 1.5 s and saved ${written}.`)
    expect(result.images).toHaveLength(1)
    expect(Object.keys(calls[0]!.params).sort()).toEqual(['agent_image', 'path', 'time_limit'])
    // The default budget, with a Cycles time limit that leaves 60 s of it for synchronization, denoising, and saving.
    expect(calls[0]!.options.timeoutMs).toBe(600_000)
    expect(calls[0]!.params.time_limit).toBe(540)
    expect(existsSync(written)).toBe(true)
  })

  it('gives a render the budget it asks for and keeps Cycles sampling within it', async () => {
    const { calls, run, schema } = harness({
      render: async (params) => {
        await writeImage(text(params.path))
        return { path: text(params.path), width: 64, height: 64, engine: 'CYCLES', camera: 'Camera', seconds: 1, image: image(text(params.path), 'image/png', 64, 64) }
      },
    })
    await run('render', { timeout_seconds: 860 })
    expect(calls[0]!.options.timeoutMs).toBe(860_000)
    expect(calls[0]!.params.time_limit).toBe(800)
    expect(schema('render').safeParse({ timeout_seconds: 900 }).success).toBe(true)
    expect(schema('render').safeParse({ timeout_seconds: 901 }).success).toBe(false)
    expect([renderSamplingSeconds(40_000), renderSamplingSeconds(1_000), renderSamplingSeconds(100)]).toEqual([30, 1, 1])
  })

  it('passes render overrides and shows a downscaled copy that it then deletes', async () => {
    const target = join(dataRoot, 'out', 'shot.png')
    let copy = ''
    const { calls, run } = harness({
      render: async (params) => {
        copy = `${(params.agent_image as { stem: string }).stem}.png`
        await writeImage(target)
        await writeImage(copy)
        return { path: target, width: 2048, height: 1024, engine: 'CYCLES', camera: 'Shot', seconds: null, image: image(copy, 'image/png', 1568, 784) }
      },
    })
    const result = await run('render', { path: target, width: 2048, height: 1024, engine: 'CYCLES', samples: 64, camera: 'Shot' })
    expect(result.text).toBe(`Rendered 2048x1024 with CYCLES from camera "Shot" and saved ${target}. The image shown is a 1568x784 copy.`)
    expect(calls[0]!.params).toMatchObject({ path: target, width: 2048, height: 1024, engine: 'CYCLES', samples: 64, camera: 'Shot' })
    expect(existsSync(copy)).toBe(false)
    expect(existsSync(target)).toBe(true)
  })
})

/** A run report with the fields that every run has. */
function runReport(fields: Partial<ScriptRunReport> & Pick<ScriptRunReport, 'folder' | 'status'>): ScriptRunReport {
  return { args: [], durationMs: 0, limitMs: 0, files: [], totalFiles: 0, ...fields }
}

describe('run_script', () => {
  const RESULTS = '/data/blender/script-runs/20261114T030000000Z-abcdef'

  it('takes an absolute .py file, a .blend file, and either the arguments of one run or up to 64 runs', () => {
    const { schema } = harness({})
    expect(schema('run_script').safeParse({ script: '/work/tools/bake.py' }).success).toBe(true)
    expect(schema('run_script').safeParse({ script: '/work/tools/BAKE.PY', blend: '/work/hero.Blend', args: ['--fps', '30'] }).success).toBe(true)
    expect(schema('run_script').safeParse({ script: 'tools/bake.py' }).success).toBe(false)
    expect(schema('run_script').safeParse({ script: '/work/tools/bake.txt' }).success).toBe(false)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', blend: '/work/hero.fbx' }).success).toBe(false)
    const runs = (count: number) => Array.from({ length: count }, (_, index) => ({ args: [String(index)] }))
    expect(schema('run_script').safeParse({ script: '/work/bake.py', runs: runs(64) }).success).toBe(true)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', runs: runs(65) }).success).toBe(false)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', runs: [] }).success).toBe(false)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', runs: [{ name: 'x'.repeat(61) }] }).success).toBe(false)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', timeout_seconds: 900 }).success).toBe(true)
    expect(schema('run_script').safeParse({ script: '/work/bake.py', timeout_seconds: 901 }).success).toBe(false)
  })

  it('runs one run with the default time limit and the call budget, and fails when it did not finish', async () => {
    const scripts = scriptRuns(call => ({
      script: call.script, runtime: 'the bpy module that WASD Engine ships', resultsDir: RESULTS, parallel: 1, durationMs: 2000,
      notes: ['Installed Python 3.13 and bpy 5.2.3 into /data/blender/venv (first use).'],
      runs: [runReport({ args: [...call.runs[0]!.args], folder: `${RESULTS}/1`, status: 'failed', exitCode: 1, durationMs: 1500, files: ['a.json'], totalFiles: 1 })],
      output: 'Traceback (most recent call last):\nValueError: no clip', omittedLines: 3,
    }))
    const { run } = harness({}, [], scripts)
    const result = await run('run_script', { script: '/work/bake.py', args: ['--clip', 'walk'] })
    expect(scripts.calls).toEqual([{ script: '/work/bake.py', runs: [{ args: ['--clip', 'walk'] }], timeoutMs: 600_000, callTimeoutMs: 900_000 }])
    expect(result.isError).toBe(true)
    expect(result.failure).toBe('SCRIPT_ERROR')
    expect(result.text).toBe('Installed Python 3.13 and bpy 5.2.3 into /data/blender/venv (first use).\n\n'
      + 'Ran /work/bake.py with the bpy module that WASD Engine ships: it failed with exit code 1 in 1.5 s.\n'
      + `Results: ${RESULTS}/1 (output.log; 1 file: a.json in files/).\n`
      + 'output (3 earlier lines are in output.log):\nTraceback (most recent call last):\nValueError: no clip')
  })

  it('runs several named runs on a .blend file with a time limit and reports each one', async () => {
    const scripts = scriptRuns(call => ({
      script: call.script, ...call.blend === undefined ? {} : { blend: call.blend }, runtime: 'Blender at /Applications/Blender.app/Contents/MacOS/Blender',
      resultsDir: RESULTS,
      parallel: 2, durationMs: 9000, notes: [],
      runs: [
        runReport({ name: 'walk', args: ['walk'], folder: `${RESULTS}/1-walk`, status: 'finished', exitCode: 0, durationMs: 4000, lastLine: 'done',
          files: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'], totalFiles: 7 }),
        runReport({ args: ['x'.repeat(200)], folder: `${RESULTS}/2`, status: 'timed-out', durationMs: 5000 }),
        runReport({ name: 'sit', args: [], folder: `${RESULTS}/3-sit`, status: 'not-started', reason: 'The call ran out of time.' }),
        runReport({ args: [], folder: `${RESULTS}/4`, status: 'failed', signal: 'SIGSEGV', durationMs: 100 }),
      ],
    }))
    const { run } = harness({}, [], scripts)
    const result = await run('run_script', {
      script: '/work/bake.py', blend: '/work/hero.blend', timeout_seconds: 30, runs: [{ name: 'walk', args: ['walk'] }, { args: ['x'] }, { name: 'sit' }, {}],
    })
    expect(scripts.calls[0]).toEqual({
      script: '/work/bake.py', blend: '/work/hero.blend', timeoutMs: 30_000, callTimeoutMs: 900_000,
      runs: [{ name: 'walk', args: ['walk'] }, { args: ['x'] }, { name: 'sit', args: [] }, { args: [] }],
    })
    expect(result.isError).toBe(false)
    expect(result.text.split('\n')).toEqual([
      'Ran /work/bake.py on /work/hero.blend 4 times, up to 2 at a time, with Blender at /Applications/Blender.app/Contents/MacOS/Blender, in 9.0 s: '
      + `1 finished, 1 failed, 1 timed out, 1 not started. Results: ${RESULTS} (summary.json, and output.log and files/ in each run's folder).`,
      '1-walk ["walk"]: finished in 4.0 s; 7 files: a.png, b.png, c.png, d.png, e.png and 2 more. Last line: done',
      `2 ${JSON.stringify(['x'.repeat(200)]).slice(0, 120)}…: was stopped at its time limit after 5.0 s; no files.`,
      '3-sit []: did not start: The call ran out of time.',
      '4 []: was ended by SIGSEGV after 0.1 s; no files.',
    ])
  })

  it('names the failure of a call without a finished run by how every run ended: SCRIPT_ERROR, WORKER_TIMEOUT, or none', async () => {
    const ends: Record<string, Pick<ScriptRunReport, 'status' | 'exitCode' | 'signal' | 'reason'>> = {
      raised: { status: 'failed', exitCode: 1 },
      exited: { status: 'failed', exitCode: 3 },
      crashed: { status: 'failed', signal: 'SIGSEGV' },
      late: { status: 'timed-out' },
      waiting: { status: 'not-started', reason: 'The call ran out of time.' },
      done: { status: 'finished', exitCode: 0 },
    }
    const scripts = scriptRuns(call => ({
      script: call.script, runtime: 'the bpy module that WASD Engine ships', resultsDir: RESULTS, parallel: 2, durationMs: 10, notes: [],
      runs: call.runs.map((request, index) => runReport({ args: [...request.args], folder: `${RESULTS}/${String(index + 1)}`, ...ends[request.args[0]!]! })),
    }))
    const { run } = harness({}, [], scripts)
    const failureOf = async (...names: string[]) => {
      const result = await run('run_script', { script: '/work/bake.py', runs: names.map(name => ({ args: [name] })) })
      return [result.isError, result.failure]
    }
    expect(await failureOf('raised', 'exited')).toEqual([true, 'SCRIPT_ERROR'])
    expect(await failureOf('late', 'late')).toEqual([true, 'WORKER_TIMEOUT'])
    expect(await failureOf('crashed')).toEqual([true, undefined])
    expect(await failureOf('waiting')).toEqual([true, undefined])
    expect(await failureOf('raised', 'late')).toEqual([true, undefined])
    expect(await failureOf('raised', 'done')).toEqual([false, undefined])
  })

  it('refuses arguments for one run beside runs', async () => {
    const scripts = scriptRuns()
    const { run } = harness({}, [], scripts)
    await expect(run('run_script', { script: '/work/bake.py', args: ['a'], runs: [{ args: ['b'] }] }))
      .rejects.toThrow('Pass args for a single run or runs for several, not both.')
    expect(scripts.calls).toEqual([])
  })

  it('says when a single run printed nothing or did not start', () => {
    const base = { script: '/work/s.py', runtime: 'the bpy module that uv installed', resultsDir: RESULTS, parallel: 1, durationMs: 10, notes: [] }
    expect(formatScriptCall({ ...base, runs: [runReport({ folder: `${RESULTS}/1`, status: 'finished', exitCode: 0, durationMs: 10, outputCut: true })], output: '', omittedLines: 0 }))
      .toBe(`Ran /work/s.py with the bpy module that uv installed: it finished in 0.0 s.\nResults: ${RESULTS}/1 (output.log (cut at scriptLogBytes); no files in files/).\n`
        + 'The script printed nothing.')
    expect(formatScriptCall({ ...base, runs: [runReport({ folder: `${RESULTS}/1`, status: 'not-started', reason: 'Too little memory.' })] }))
      .toBe('Ran /work/s.py with the bpy module that uv installed: it did not start: Too little memory.')
  })
})

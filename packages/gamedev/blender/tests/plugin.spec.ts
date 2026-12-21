/**
 * Host plugin: configuration validation, MCP server registration, removal on disposal, and the
 * registered command line, which serves the Blender tools and the server instructions alone, without the
 * `wasd_model` reference that connected agents read after them, from this source checkout.
 */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { AGENT_IMAGE_MAX_EDGE, decodeServerOptions } from '@deepseek-ai/dsh-app-mcp'
import type { McpServerRegistration } from '@deepseek-ai/dsh-mcp-manager'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { expect, it, onTestFinished } from 'vitest'
import { parseServerOptions } from '../src/environment.ts'
import * as Blender from '../src/index.ts'
import { BLENDER_INSTRUCTIONS } from '../src/instructions.ts'

interface FakeManager {
  readonly registered: Map<string, McpServerRegistration>
  register(name: string, entry: McpServerRegistration): () => void
}

function fakeManager(): FakeManager {
  const registered = new Map<string, McpServerRegistration>()
  return {
    registered,
    register(name, entry) {
      if (registered.has(name)) throw new Error(`mcp-manager: server "${name}" is already configured or registered`)
      registered.set(name, entry)
      return () => { registered.delete(name) }
    },
  }
}

const WORKER_ENTRY = fileURLToPath(new URL('../src/worker.ts', import.meta.url))

it('registers the wasd_blender stdio server with its options and removes it when the plugin is disposed', async () => {
  const ctx = new Context()
  try {
    const manager = fakeManager()
    ctx.provide('mcpManager', manager)
    const fiber = ctx.plugin(Blender, { dataRoot: '/data/blender', backend: 'app', blenderPath: '/opt/blender/blender', requestTimeoutMs: 120_000 })
    await fiber
    expect([...manager.registered.keys()]).toEqual(['wasd_blender'])
    const entry = manager.registered.get('wasd_blender')
    expect(entry).toMatchObject({
      transport: 'stdio', command: process.execPath, toolCallTimeoutMs: 900_000, startupTimeoutMs: 30_000,
      env: { ELECTRON_RUN_AS_NODE: '1', PYTHONPATH: '', PYTHONHOME: '', VIRTUAL_ENV: '' },
    })
    // Tests load src/index.ts, so the entry is the TypeScript server, which runs through tsx.
    const [importFlag, loader, script = '', encoded = ''] = entry?.args ?? []
    expect([importFlag, loader, script]).toEqual(['--import', import.meta.resolve('tsx/esm'), WORKER_ENTRY])
    expect(parseServerOptions(decodeServerOptions([process.execPath, script, encoded]))).toEqual({
      dataRoot: '/data/blender', backend: 'app', bpyVersion: '5.3.1', pythonVersion: '3.13', uvPath: '', blenderPath: '/opt/blender/blender',
      startupTimeoutMs: 30_000, firstStartupTimeoutMs: 180_000, requestTimeoutMs: 120_000, toolCallTimeoutMs: 900_000, graceMs: 3000,
      maxLogBytes: 65_536, maxWorkers: 4, workerMemoryBytes: 8 * 1024 ** 3, workerCores: 4, minAvailableMemoryBytes: 1024 ** 3,
      workerIdleTimeoutMs: 1_800_000,
      workerReclaimIdleMs: 120_000, addonStore: '', maxScripts: 4, scriptMemoryBytes: 2 * 1024 ** 3, scriptCores: 2, keptScriptResults: 20, scriptLogBytes: 16 * 1024 ** 2,
      executePreviewEdge: 512, executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
      modelUploads: true,
      runtimeDownload: true, runtimeVersion: '5.3.1-wasd.1', runtimeManifestSha256: '217e91216fe01908fda4f6b359b7a3f5c48ce73b412f6e60cb1b300137bc37b7',
      runtimeManifestUrl: 'https://github.com/WASDEngine/WASD-Engine/releases/download/blender-5.3.1-wasd.1/manifest.json',
    })
    await fiber.dispose()
    expect(manager.registered.size).toBe(0)
    await ctx.plugin(Blender, { dataRoot: '/data/blender' })
    expect(manager.registered.has('wasd_blender')).toBe(true)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('serves the Blender tools with the server instructions alone from the registered command line without starting Blender', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const manager = fakeManager()
  ctx.provide('mcpManager', manager)
  // A data root that does not exist: listing the tools must not touch it.
  await ctx.plugin(Blender, { dataRoot: '/nonexistent/wasd-blender-plugin-spec' })
  const entry = manager.registered.get('wasd_blender')!
  const transport = new StdioClientTransport({ command: entry.command!, args: entry.args!, env: entry.env!, stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
  const client = new Client({ name: 'spec', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
  onTestFinished(() => client.close())
  await client.connect(transport).catch((error: unknown) => { throw new Error(`the Blender server did not start: ${stderr}`, { cause: error }) })
  expect(client.getServerVersion()).toMatchObject({ name: 'wasd_blender' })
  // The system prompt text of WASD Engine's own Sessions: the wasd_model reference is for connected agents only.
  expect(client.getInstructions()).toBe(BLENDER_INSTRUCTIONS)
  expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([
    'build_models', 'scene_info', 'object_info', 'execute_python', 'new_scene', 'open_blend', 'save_blend', 'import_file',
    'export_gltf', 'export_file', 'render_preview', 'render', 'python_api', 'run_script', 'edit_video', 'checkpoint', 'undo',
    'close_session',
  ])
}, 60_000)

it('refuses relative paths before registering', () => {
  const ctx = new Context()
  for (const field of ['dataRoot', 'uvPath', 'blenderPath'] as const) {
    const config = Blender.Config({ dataRoot: '/data/blender', [field]: 'relative/path' })
    expect(() => { Blender.apply(ctx, config) }).toThrow(`Blender plugin: ${field} must be an absolute path, got "relative/path"`)
  }
})

it('registers with a first start budget shorter than the budget of later starts', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const manager = fakeManager()
  ctx.provide('mcpManager', manager)
  await ctx.plugin(Blender, { dataRoot: '/data/blender', startupTimeoutMs: 60_000, firstStartupTimeoutMs: 59_999 })
  expect(manager.registered.has('wasd_blender')).toBe(true)
})

it('refuses a model time limit longer than one tool call may take before registering', () => {
  const ctx = new Context()
  const manager = fakeManager()
  ctx.provide('mcpManager', manager)
  const config = Blender.Config({ dataRoot: '/data/blender', toolCallTimeoutMs: 300_000, requestTimeoutMs: 120_000 })
  expect(() => { Blender.apply(ctx, config) }).toThrow('Blender plugin: modelTimeoutMs (300000) must be at most toolCallTimeoutMs less 30000 '
    + '(270000), the time that one build_models call may take')
  expect(manager.registered.size).toBe(0)
})

it('validates versions, backends, budgets, preview sizes, and the options of build_models and of the model uploads', () => {
  expect(Blender.Config({ dataRoot: '/d' })).toEqual({
    dataRoot: '/d', backend: 'auto', bpyVersion: '5.3.1', pythonVersion: '3.13', uvPath: '', blenderPath: '', startupTimeoutMs: 30_000,
    firstStartupTimeoutMs: 180_000, toolCallTimeoutMs: 900_000, requestTimeoutMs: 600_000, graceMs: 3000, maxLogBytes: 65_536,
    maxWorkers: 4, workerMemoryBytes: 8 * 1024 ** 3, workerCores: 4, minAvailableMemoryBytes: 1024 ** 3, workerIdleTimeoutMs: 1_800_000,
    workerReclaimIdleMs: 120_000, addonStore: '', maxScripts: 4, scriptMemoryBytes: 2 * 1024 ** 3, scriptCores: 2, keptScriptResults: 20, scriptLogBytes: 16 * 1024 ** 2,
    executePreviewEdge: 512, executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
    modelUploads: true,
    modelUploadIntervalMs: 10_000, modelUploadTimeoutMs: 300_000, modelUploadMinBytesPerSecond: 64 * 1024, modelUploadAttempts: 8,
    modelUploadRetryMs: 60_000, modelUploadRetryMaxMs: 3_600_000, modelUploadKeepMs: 86_400_000, modelUploadPendingBytes: 1024 ** 3,
  })
  expect(Blender.Config({ dataRoot: '/d', executePreviewEdge: 64, executePreviewMaxEdge: AGENT_IMAGE_MAX_EDGE }))
    .toMatchObject({ executePreviewEdge: 64, executePreviewMaxEdge: AGENT_IMAGE_MAX_EDGE })
  expect(Blender.Config({ dataRoot: '/d', modelTimeoutMs: 10_000, modelPictureEdge: AGENT_IMAGE_MAX_EDGE / 2, sheetMaxPixels: 64_000 }))
    .toMatchObject({ modelTimeoutMs: 10_000, modelPictureEdge: 784, sheetMaxPixels: 64_000 })
  for (const invalid of [{}, { dataRoot: '/d', backend: 'gpu' }, { dataRoot: '/d', bpyVersion: '5.2' }, { dataRoot: '/d', pythonVersion: '2.7' },
    { dataRoot: '/d', requestTimeoutMs: 0 }, { dataRoot: '/d', toolCallTimeoutMs: 2_147_483_648 }, { dataRoot: '/d', startupTimeoutMs: 0 },
    { dataRoot: '/d', firstStartupTimeoutMs: 0 }, { dataRoot: '/d', firstStartupTimeoutMs: 2_147_483_648 }, { dataRoot: '/d', maxLogBytes: 0 },
    { dataRoot: '/d', executePreviewEdge: 63 }, { dataRoot: '/d', executePreviewMaxEdge: AGENT_IMAGE_MAX_EDGE + 1 },
    { dataRoot: '/d', modelTimeoutMs: 9999 }, { dataRoot: '/d', modelPictureEdge: 785 }, { dataRoot: '/d', sheetMaxPixels: 63_999 },
    { dataRoot: '/d', sheetMaxPixels: AGENT_IMAGE_MAX_EDGE ** 2 + 1 }, { dataRoot: '/d', modelUploads: 'yes' },
    { dataRoot: '/d', modelUploadIntervalMs: 999 }, { dataRoot: '/d', modelUploadTimeoutMs: 999 }, { dataRoot: '/d', modelUploadMinBytesPerSecond: 0 },
    { dataRoot: '/d', modelUploadAttempts: 0 }, { dataRoot: '/d', modelUploadRetryMs: 999 }, { dataRoot: '/d', modelUploadRetryMaxMs: 2_147_483_648 },
    { dataRoot: '/d', modelUploadKeepMs: 0 }]) {
    expect(() => Blender.Config(invalid as never)).toThrow()
  }
})

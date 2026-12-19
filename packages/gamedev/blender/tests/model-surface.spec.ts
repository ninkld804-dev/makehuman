/**
 * Model-visible text of the Blender MCP server: its name, which qualifies every tool name, instructions, and tool
 * declarations, and the description and guide that agents connected through WASD Engine's MCP server read.
 */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { TOOL_CALL_RESERVE_MS } from '@deepseek-ai/dsh-app-mcp'
import type { GameMcpProvider } from '@deepseek-ai/dsh-game-mcp'
import * as Blender from '../src/index.ts'
import { BLENDER_GAME_MCP_DESCRIPTION, BLENDER_INSTRUCTIONS, BLENDER_SERVER_NAME } from '../src/instructions.ts'
import { WASD_MODEL_REFERENCE } from '../src/model-reference.ts'
import { ModelHandOvers } from '../src/model-uploads.ts'
import { SourceCopies } from '../src/models.ts'
import { blenderTools } from '../src/tools.ts'

// The budgets, preview size, and build_models options of the default Config, as the server passes them: a worker
// request may use the tool-call budget less the reserve.
const tools = blenderTools({
  call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot: '/data/blender', requestTimeoutMs: 600_000, maxTimeoutMs: 900_000 - TOOL_CALL_RESERVE_MS,
}, {
  run: () => Promise.reject(new Error('no script runs in this spec')), runAndRead: () => Promise.reject(new Error('no script runs in this spec')),
}, {
  executePreviewEdge: 512, executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
  modelUploads: false,
}, new SourceCopies(), new ModelHandOvers('/data/blender'))

it('names the server wasd_blender, so the model calls mcp__wasd_blender__<tool>', () => {
  expect(BLENDER_SERVER_NAME).toBe('wasd_blender')
})

it('tells connected agents to make the game\'s 3D models that they do not download in Blender, level pieces included, rather than from primitives built in code', () => {
  expect(BLENDER_GAME_MCP_DESCRIPTION).toBe('Build .glb models from short Python scripts, with shapes, bevels, and baked '
    + 'textures that code-built primitives cannot match. Make every model the player sees here unless downloaded, level pieces included.')
})

it('keeps the instructions within 6100 characters and names every tool the server provides', () => {
  expect(BLENDER_INSTRUCTIONS.length).toBeLessThanOrEqual(6100)
  expect(tools).toHaveLength(18)
  for (const { name } of tools) expect(BLENDER_INSTRUCTIONS).toMatch(new RegExp(`(?<!\\w)${name}(?!\\w)`, 'u'))
  expect(BLENDER_INSTRUCTIONS).toMatchSnapshot('instructions')
})

it('gives connected agents the server instructions, then the wasd_model reference, then the note on their Blender sessions', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const provided: GameMcpProvider[] = []
  ctx.provide('mcpManager', { register: () => () => {}, list: () => [] })
  ctx.provide('tools', { getAll: () => [] })
  ctx.provide('gameMcp', { provide: (provider: GameMcpProvider) => { provided.push(provider); return () => {} } })
  await ctx.plugin(Blender, { dataRoot: '/data/blender' })
  expect(provided.map(provider => provider.id)).toEqual(['blender'])
  const instructions = provided[0]?.instructions ?? ''
  const beforeNote = `${BLENDER_INSTRUCTIONS}\n\n${WASD_MODEL_REFERENCE}\n\n`
  expect(instructions.startsWith(beforeNote)).toBe(true)
  expect(instructions.slice(beforeNote.length)).toMatchSnapshot('session note')
})

it('runs only the tools that replace the scene, look at all of it, or do not use it after a stop that lost Blender\'s state', () => {
  expect(Object.fromEntries(tools.map(tool => [tool.name, tool.afterLostState]))).toEqual({
    build_models: 'run', scene_info: 'run', object_info: 'fail', execute_python: 'fail', new_scene: 'run', open_blend: 'run',
    save_blend: 'fail', import_file: 'fail', export_gltf: 'fail', export_file: 'fail', render_preview: 'run', render: 'fail',
    python_api: 'run', run_script: 'run', edit_video: 'run', checkpoint: 'fail', undo: 'fail', close_session: 'run',
  })
})

it('pins the tool declarations', () => {
  const declarations = tools.map(tool => ({
    name: tool.name, title: tool.title, description: tool.description, input: z.toJSONSchema(z.object(tool.input)),
  }))
  expect(declarations).toMatchSnapshot('tool declarations')
})

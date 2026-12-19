/** Model-visible text of the GIMP MCP server: its name, which qualifies every tool name, instructions, and tool declarations. */
import { expect, it } from 'vitest'
import { z } from 'zod'
import { TOOL_CALL_RESERVE_MS } from '@deepseek-ai/dsh-app-mcp'
import { GIMP_INSTRUCTIONS, GIMP_SERVER_NAME } from '../src/instructions.ts'
import { gimpTools } from '../src/tools.ts'

// The budgets of the default Config, as the server passes them: a worker request may use the tool-call budget less the reserve.
const tools = gimpTools({
  call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot: '/data/gimp', requestTimeoutMs: 600_000, maxTimeoutMs: 900_000 - TOOL_CALL_RESERVE_MS,
})

it('names the server wasd_gimp, so the model calls mcp__wasd_gimp__<tool>', () => {
  expect(GIMP_SERVER_NAME).toBe('wasd_gimp')
})

it('keeps the instructions within 6000 characters and names the server\'s tools, after the tools of other plugins that make and show sets of images', () => {
  expect(GIMP_INSTRUCTIONS.length).toBeLessThanOrEqual(6000)
  // New art, cutouts, sizing, and a look at a set belong to image_generate and asset_sheet; GIMP edits a set in one script.
  const [first] = GIMP_INSTRUCTIONS.split('\n\n')
  expect(first).toBe('image_generate, when you have it, makes new 2D art on a transparent background and already trims and resizes what it makes, and asset_sheet draws a set of images on one picture. '
    + 'Use GIMP for the edits they do not do: recolor, outline, glow, clean up, make textures seamless, and pack sprite sheets. '
    + 'Edit a set of images in one execute_python call that loops over the files, not one call per image.')
  const names = new Set(tools.map(tool => tool.name))
  const mentioned = [
    'new_image', 'open_image', 'list_images', 'close_image', 'image_info', 'snapshot', 'layer', 'select', 'draw', 'transform',
    'filters', 'filter_info', 'apply_filter', 'pdb_search', 'pdb_describe', 'pdb_run', 'execute_python', 'export_image',
    'save_xcf', 'make_sprite_sheet', 'make_seamless',
  ]
  for (const name of mentioned) {
    expect(GIMP_INSTRUCTIONS).toContain(name)
    expect(names.has(name)).toBe(true)
  }
  expect(GIMP_INSTRUCTIONS).toMatchSnapshot('instructions')
})

it('runs only the tools that open or create images, list them, or do not use them after a stop that lost GIMP\'s state', () => {
  expect(Object.fromEntries(tools.map(tool => [tool.name, tool.afterLostState]))).toEqual({
    list_images: 'run', open_image: 'run', new_image: 'run', image_info: 'fail', snapshot: 'fail', export_image: 'fail',
    save_xcf: 'fail', close_image: 'fail', layer: 'fail', select: 'fail', transform: 'fail', draw: 'fail', filters: 'run',
    filter_info: 'run', apply_filter: 'fail', pdb_search: 'run', pdb_describe: 'run', pdb_run: 'fail', execute_python: 'fail',
    make_sprite_sheet: 'run', make_seamless: 'fail',
  })
})

it('pins the tool declarations', () => {
  const declarations = tools.map(tool => ({
    name: tool.name, title: tool.title, description: tool.description, input: z.toJSONSchema(z.object(tool.input)),
  }))
  expect(declarations).toMatchSnapshot('tool declarations')
})

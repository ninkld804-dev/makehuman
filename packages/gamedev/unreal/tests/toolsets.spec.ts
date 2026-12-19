import { describe, expect, it } from 'vitest'
import type { EditorTool, EditorToolset } from '../src/editor.ts'
import { ToolCatalog } from '../src/toolsets.ts'

const vector = { type: 'object', title: 'Vector', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x'] }
const actor = { type: 'object', title: '/Script/Engine.Actor', properties: { refPath: { type: 'string' } } }

const TOOLSETS: readonly EditorToolset[] = [
  {
    name: 'EditorToolset.LevelToolset',
    description: 'Levels.',
    tools: [
      {
        name: 'EditorToolset.LevelToolset.LoadLevel',
        description: 'Opens a level.\nIt closes the open one. More about it.',
        inputSchema: { type: 'object', properties: { levelPath: { type: 'string', description: 'The level\'s\n package.' } }, required: ['levelPath'] },
        outputSchema: { type: 'object', properties: { returnValue: { type: 'boolean' } } },
      },
      {
        name: 'EditorToolset.LevelToolset.AddActor',
        description: 'Adds an actor without a period and with a description that goes on for much longer than one line of a search result may, so that the listing has to shorten it somewhere near here',
        inputSchema: {
          type: 'object',
          properties: {
            at: { ...vector, default: { x: 0, y: 0 }, description: 'Where.' },
            parent: { ...actor, default: null },
            bare: { type: 'object', properties: { refPath: { type: 'string' } } },
            kind: { enum: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] },
            tags: { type: 'array', items: { type: 'string' } },
            modes: { type: 'array', items: { enum: ['Fast', 'Slow'] } },
            either: { oneOf: [{ type: 'string' }, vector] },
            free: { type: 'object' },
            nested: { type: 'object', properties: { inner: { type: 'object', properties: { deep: vector } } } },
            many: { type: ['string', 'null'] },
            unknown: {},
            odd: true,
          },
          required: ['at'],
        },
        outputSchema: { type: 'object', properties: { returnValue: { ...actor, description: 'The new\nactor.' } } },
      },
      { name: 'EditorToolset.LevelToolset.SaveLevel', description: '', inputSchema: {}, outputSchema: { type: 'object', properties: { returnValue: { type: 'null' } } } },
    ],
  },
  { name: 'EditorToolset.AssetToolset', description: '', tools: [{ name: 'EditorToolset.AssetToolset.SaveAsset', description: 'Saves an asset.', inputSchema: {} }] },
  { name: 'Niagara.LevelToolset', description: '', tools: [{ name: 'Niagara.LevelToolset.SaveLevel', description: 'Saves effects.', inputSchema: {}, outputSchema: {} }] },
]

describe('ToolCatalog', () => {
  const catalog = new ToolCatalog(TOOLSETS)

  it('lists the groups by plugin', () => {
    expect(catalog.size).toBe(5)
    expect(catalog.overview()).toBe('EditorToolset: LevelToolset (3), AssetToolset (1)\nNiagara: LevelToolset (1)')
  })

  it('searches names and descriptions, or lists a group, in short lines', () => {
    expect(catalog.search('opens a level', 5)).toBe('EditorToolset.LevelToolset.LoadLevel(levelPath: string)\n  Opens a level.')
    expect(catalog.search('AssetToolset', 5)).toBe('EditorToolset.AssetToolset.SaveAsset()\n  Saves an asset.')
    expect(catalog.search('EditorToolset.LevelToolset', 2)).toMatchInlineSnapshot(`
      "EditorToolset.LevelToolset.LoadLevel(levelPath: string)
        Opens a level.
      EditorToolset.LevelToolset.AddActor(at: Vector, parent?: {refPath: string} (Engine.Actor), bare?: {refPath: string}, kind?: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | …, tags?: string[], modes?: ("Fast" | "Slow")[], either?: string | Vector, free?: object, nested?: object, many?: string | null, unknown?: any, odd?: any)
        Adds an actor without a period and with a description that goes on for much longer than one line of a search result may, so that the listing has to shorten it …
      1 more match; add words to narrow the search."
    `)
    expect(catalog.search('zebra quantum', 5)).toBe('No tool matches "zebra quantum". Try fewer or other words, or unreal_tools without arguments for the groups.')
  })

  it('adds the tools that match most of the words, those whose names match first', () => {
    expect(catalog.search('save level effects', 5)).toBe([
      'Niagara.LevelToolset.SaveLevel()\n  Saves effects.',
      'These match most of the words:',
      'EditorToolset.LevelToolset.SaveLevel()\n  ',
    ].join('\n'))
    expect(catalog.search('save level effects', 1)).toBe('Niagara.LevelToolset.SaveLevel()\n  Saves effects.')
    const tool = (name: string, description: string): EditorTool => ({ name, description, inputSchema: {} })
    const lights = new ToolCatalog([{ name: 'A.B', description: '', tools: [tool('A.B.Other', 'Adds a light.'), tool('A.B.AddLight', 'Makes one.')] }])
    expect(lights.search('add a red light', 5)).toBe([
      'No tool matches every word; these match most of them:',
      'A.B.AddLight()\n  Makes one.',
      'A.B.Other()\n  Adds a light.',
    ].join('\n'))
  })

  it('describes tools in full', () => {
    expect(catalog.describe(['LevelToolset.LoadLevel', 'EditorToolset.LevelToolset.AddActor', 'EditorToolset.LevelToolset.SaveLevel', 'AssetToolset.SaveAsset', 'Niagara.LevelToolset.SaveLevel'])).toMatchInlineSnapshot(`
      "EditorToolset.LevelToolset.LoadLevel
      Opens a level.
      It closes the open one. More about it.
      - levelPath: string. The level's package.
      Returns boolean

      EditorToolset.LevelToolset.AddActor
      Adds an actor without a period and with a description that goes on for much longer than one line of a search result may, so that the listing has to shorten it somewhere near here
      - at: {x: number, y?: number}. Where. Default: {"x":0,"y":0}.
      - parent?: {refPath: string} (Engine.Actor)
      - bare?: {refPath: string}
      - kind?: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J"
      - tags?: string[]
      - modes?: ("Fast" | "Slow")[]
      - either?: string | {x: number, y?: number}
      - free?: object
      - nested?: {inner?: {deep?: Vector}}
      - many?: string | null
      - unknown?: any
      - odd?: any
      Returns {refPath: string} (Engine.Actor): The new actor.

      EditorToolset.LevelToolset.SaveLevel

      EditorToolset.AssetToolset.SaveAsset
      Saves an asset.

      Niagara.LevelToolset.SaveLevel
      Saves effects."
    `)
  })

  it('finds a tool by its full name or by group and name, and suggests others for a wrong one', () => {
    expect(catalog.find('LevelToolset.LoadLevel').name).toBe('EditorToolset.LevelToolset.LoadLevel')
    expect(() => catalog.find('LoadLevel')).toThrow('The editor has no tool "LoadLevel". Did you mean EditorToolset.LevelToolset.LoadLevel')
    expect(() => catalog.find('LevelToolset.SaveLevel')).toThrow('2 tools are named LevelToolset.SaveLevel. Did you mean EditorToolset.LevelToolset.SaveLevel, Niagara.LevelToolset.SaveLevel?')
    expect(() => catalog.find('zzz.qqq')).toThrow(expect.objectContaining({ code: 'UNREAL_ARGUMENT', message: 'The editor has no tool "zzz.qqq". Search with unreal_tools.' }))
  })
})

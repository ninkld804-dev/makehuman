/** The tools that change a project through its windowless editor, or package it, against a stand-in engine. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { text } from './composition.ts'
import type { FakeUnrealConfig } from './fake-unreal.ts'
import { writeFiles } from './scratch.ts'
import { studio, type Studio } from './studio.ts'

const tool = (name: string, description = 'Does it.'): object => ({ name, description, inputSchema: { type: 'object', properties: { path: { type: 'string' } } } })

const TOOLSETS = [
  { name: 'Levels.LevelToolset', tools: [tool('Levels.LevelToolset.LoadLevel', 'Opens a level.'), tool('Levels.LevelToolset.SaveLevel', 'Saves the level.')] },
  { name: 'Looks.CaptureToolset', tools: ['One', 'Many', 'Plain', 'Done', 'List'].map(name => tool(`Looks.CaptureToolset.${name}`)) },
]

/** What the script that saves the project's changes returns; a part of its text names it. */
const SAVES = '_wasd_save()'

/** A project with an editor that has some tools; what the editor changed is saved unless `code` says otherwise. */
async function withEditor(editor: FakeUnrealConfig['editor'] = {}, ...options: [Parameters<typeof studio>[1]?]): Promise<Studio> {
  const code = { [SAVES]: { value: { saved: [], unsaved: [] } }, ...editor.code }
  const made = await studio({ editor: { toolsets: TOOLSETS, ...editor, code } }, ...options)
  await writeFiles(made.work, { 'Race.uproject': '{}' })
  return made
}

async function failure(made: Studio, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = await made.call(name, args)
  expect(result.isError).toBe(true)
  return text(result)
}

describe('unreal_tools', () => {
  it('lists the groups, searches, and describes', async () => {
    const made = await withEditor()
    expect(text(await made.call('unreal_tools'))).toBe(
      'The editor has 7 tools in these groups, each with its number of tools:\nLevels: LevelToolset (2)\nLooks: CaptureToolset (5)')
    expect(text(await made.call('unreal_tools', { search: 'level', limit: 1 }))).toBe(
      'Levels.LevelToolset.LoadLevel(path?: string)\n  Opens a level.\n1 more match; add words to narrow the search.')
    expect(text(await made.call('unreal_tools', { describe: ['LevelToolset.LoadLevel'], search: 'saves' }))).toBe(
      'Levels.LevelToolset.LoadLevel\nOpens a level.\n- path?: string\n\nLevels.LevelToolset.SaveLevel(path?: string)\n  Saves the level.')
    expect(text(await made.call('unreal_tools', { describe: [] }))).toContain('The editor has 7 tools')
    expect(await failure(made, 'unreal_tools', { limit: 61 })).toBe('Error: limit must be from 1 to 60.')
    // The editor lists its tools once.
    expect(await made.requests('tools')).toHaveLength(1)
  })
})

describe('unreal_edit', () => {
  it('runs calls in order, saves, and reports what the editor logged', async () => {
    const made = await withEditor({
      tools: { 'Levels.LevelToolset.LoadLevel': { value: { refPath: '/Game/A.A' } }, 'Looks.CaptureToolset.Plain': { value: 'plain words' }, 'Looks.CaptureToolset.Done': {} },
      code: { [SAVES]: { value: { saved: ['/Game/A'], unsaved: ['/Temp/Untitled_1'] } } },
      logs: [{ level: 'warning', message: 'careful' }, { level: 'stdout', message: 'noise' }],
    })
    const result = await made.call('unreal_edit', { calls: [{ tool: 'LevelToolset.LoadLevel', args: { path: '/Game/A' } }, { tool: 'CaptureToolset.Plain' }, { tool: 'CaptureToolset.Done' }] })
    expect(text(result)).toBe([
      '1. Levels.LevelToolset.LoadLevel: {"refPath":"/Game/A.A"}', '2. Looks.CaptureToolset.Plain: plain words', '3. Looks.CaptureToolset.Done: done', '',
      'Saved /Game/A.',
      'Not saved: /Temp/Untitled_1. A level that was never saved needs a path first, such as with EditorToolset.LevelToolset.CreateLevel.', '',
      'The editor logged:', '- warning: careful',
    ].join('\n'))
    expect((await made.requests('tool')).map(({ tool: name, input }) => [name, input])).toEqual([
      ['Levels.LevelToolset.LoadLevel', '{"path":"/Game/A"}'], ['Looks.CaptureToolset.Plain', '{}'], ['Looks.CaptureToolset.Done', '{}'],
    ])
  })

  it('stops at the first call that fails, keeps what came before, and quotes its reason once', async () => {
    const made = await withEditor({
      tools: { 'Levels.LevelToolset.LoadLevel': { error: 'no such level' }, 'Looks.CaptureToolset.Done': {} },
      code: { [SAVES]: { value: { saved: ['/Game/B'], unsaved: [] } } },
      logs: [{ level: 'error', message: 'Tool failed: no such level' }, { level: 'error', message: 'another' }],
    })
    const calls = [{ tool: 'CaptureToolset.Done' }, { tool: 'LevelToolset.LoadLevel' }, { tool: 'CaptureToolset.Done' }]
    expect(text(await made.call('unreal_edit', { calls }))).toBe([
      '1. Looks.CaptureToolset.Done: done', '2. Levels.LevelToolset.LoadLevel: failed: no such level', '1 call did not run.', '', 'Saved /Game/B.', '',
      'The editor logged:', '- error: another',
    ].join('\n'))
    expect(text(await made.call('unreal_edit', { calls: [calls[1], ...calls], save: false }))).toBe('1. Levels.LevelToolset.LoadLevel: failed: no such level\n3 calls did not run.')
    expect(await made.requests('eval')).toHaveLength(1)
  })

  it('checks every call before the first one runs', async () => {
    const made = await withEditor()
    expect(await failure(made, 'unreal_edit', { calls: [] })).toBe('Error: calls needs 1 to 40 calls.')
    expect(await failure(made, 'unreal_edit', { calls: Array.from({ length: 41 }, () => ({ tool: 'x' })) })).toBe('Error: calls needs 1 to 40 calls.')
    expect(await failure(made, 'unreal_edit', { calls: [{ tool: 'LevelToolset.LoadLevel' }, { tool: 'LevelToolset.Load' }] })).toContain('The editor has no tool "LevelToolset.Load". Did you mean ')
    expect(await made.requests('tool')).toEqual([])
  })

  it('shows the pictures that a tool returns, shrunk to what agents see', async () => {
    const picture = async (width: number, height: number): Promise<object> => ({
      mimeType: 'image/png', data: (await sharp({ create: { width, height, channels: 3, background: '#00ff00' } }).png().toBuffer()).toString('base64'),
    })
    const small = await picture(8, 4)
    const tools = {
      'Looks.CaptureToolset.One': { value: { image: await picture(3000, 1500), label: 'wide' } },
      'Looks.CaptureToolset.Many': { value: [small, small, small, small, small] },
      'Looks.CaptureToolset.List': { value: [null, 5, { mimeType: 'text/plain', data: 'x' }] },
      // JSON without the editor's usual wrapper.
      'Looks.CaptureToolset.Plain': { value: '["bare"]' },
    }
    const calls = [{ tool: 'CaptureToolset.One' }, { tool: 'CaptureToolset.Many' }, { tool: 'CaptureToolset.List' }, { tool: 'CaptureToolset.Plain' }]
    const made = await withEditor({ tools })
    const result = await made.call('unreal_edit', { calls })
    expect(text(result)).toBe([
      '1. Looks.CaptureToolset.One: {"image":"picture 1","label":"wide"}',
      '2. Looks.CaptureToolset.Many: ["picture 1","picture 2","picture 3","picture 4","picture 5"] 1 picture is not shown.',
      '3. Looks.CaptureToolset.List: [null,5,{"mimeType":"text/plain","data":"x"}]',
      '4. Looks.CaptureToolset.Plain: ["bare"]',
    ].join('\n'))
    expect(result.content).toHaveLength(6)
    const sizes = await Promise.all(made.images.map(async ({ data }) => await sharp(data).metadata()))
    expect(sizes.map(({ width, height }) => [width, height])).toEqual([[1516, 758], [8, 4], [8, 4], [8, 4], [8, 4]])
    const blind = await withEditor({ tools }, { vision: false })
    expect(text(await blind.call('unreal_edit', { calls: calls.slice(0, 2) }))).toContain('"picture 5"] 5 pictures are not shown.')
  })

  it('reports an editor that ends, and changes that it cannot save', async () => {
    const made = await withEditor({ closeOn: 'tool' })
    expect(await failure(made, 'unreal_edit', { calls: [{ tool: 'LevelToolset.LoadLevel' }] })).toContain('The Unreal editor closed its connection.')
    await made.configure({ editor: { toolsets: TOOLSETS, tools: { 'Looks.CaptureToolset.Done': {} }, code: { [SAVES]: { error: 'disk full' } } } })
    expect(await failure(made, 'unreal_edit', { calls: [{ tool: 'CaptureToolset.Done' }] })).toBe('Error: The editor could not save the changes:\ndisk full')
  })
})

describe('unreal_python', () => {
  it('runs code in the editor and saves what it changed', async () => {
    const lines = Array.from({ length: 62 }, (_, index) => `line ${index}`)
    const made = await withEditor({ code: {
      [SAVES]: { value: { saved: ['/Game/A'], unsaved: [] } }, many: { value: [1, 2], output: lines }, bad: { error: 'Traceback:\nboom' }, quiet: {},
    } })
    expect(text(await made.call('unreal_python', { code: 'many' }))).toBe([...lines.slice(0, 60), '… 2 more lines', 'Value: [1,2]', '', 'Saved /Game/A.'].join('\n'))
    expect(text(await made.call('unreal_python', { code: 'bad' }))).toBe('The code failed:\nTraceback:\nboom\n\nSaved /Game/A.')
    expect(text(await made.call('unreal_python', { code: 'quiet', save: false }))).toBe('The code ran.')
    expect((await made.requests('eval')).map(({ code }) => (code as string).includes(SAVES))).toEqual([false, true, false, true, false])
  })

  it('runs code in the running game', async () => {
    const made = await withEditor()
    await made.configure({ game: { code: { where: { value: 'here' } }, logsOn: { eval: [{ level: 'error', message: 'Accessed None' }] } } })
    expect(await failure(made, 'unreal_python', { code: 'where', where: 'game' })).toContain('unreal_run')
    await made.call('unreal_run')
    expect(text(await made.call('unreal_python', { code: 'where', where: 'game' }))).toBe('Value: "here"\n\nThe game logged:\n- error: Accessed None')
  })
})

describe('unreal_package', () => {
  it('packages the game beside the project or where the call says', async () => {
    const made = await withEditor()
    const beside = `${made.work} builds/Race.app`
    expect(text(await made.call('unreal_package'))).toBe(`Packaged the game: ${beside}`)
    expect(await readFile(join(beside, 'Contents', 'game'), 'utf8')).toBe('Shipping')
    expect(text(await made.call('unreal_package', { configuration: 'development', folder: 'out' }))).toBe(`Packaged the game: ${made.work}/out/Race.app`)
    expect(await readFile(join(made.work, 'out', 'Race.app', 'Contents', 'game'), 'utf8')).toBe('Development')
    await made.configure({ package: { exitCode: 25, stdout: 'ERROR: Cook failed.\n' } })
    expect(await failure(made, 'unreal_package')).toBe('Error: Packaging Race failed:\nERROR: Cook failed.')
  })
})

/** What the plugin offers to agents, to the Game tab, and to the choice of engines, as the user's choice changes. */
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GameEngineId, GameEnginesView } from '@deepseek-ai/dsh-game-engines'
import type { GodotFollowItem, GodotRuntimeView } from '@deepseek-ai/dsh-godot'
import { describe, expect, it, vi } from 'vitest'
import { EPIC_TERMS } from '../src/own-build.ts'
import { unrealPrompt } from '../src/prompt.ts'
import { text } from './composition.ts'
import { going, writeFiles } from './scratch.ts'
import { studio, type Studio } from './studio.ts'

const TOOLS = ['unreal_project', 'unreal_run', 'unreal_play', 'unreal_logs', 'unreal_stop', 'unreal_tools', 'unreal_edit', 'unreal_python', 'unreal_package']

/** The tools that the Session's agent has, and whether its system prompt has their guide. */
const offered = async ({ ctx }: Studio): Promise<[readonly string[], boolean]> => [
  TOOLS.filter(name => ctx.tools.get(name) !== undefined),
  (await ctx.systemPrompt.assemble()).sections.find(({ name }) => name === 'unreal')?.text === unrealPrompt('5.9'),
]

/** Read a stream into a list until the spec ends. */
function collect<T>(made: Studio, stream: (signal: AbortSignal) => AsyncIterable<T>): T[] {
  const items: T[] = []
  const stop = new AbortController()
  made.ctx.effect(() => () => { stop.abort() })
  void (async () => { for await (const item of stream(stop.signal)) items.push(item) })().catch(() => {})
  return items
}

/** The states of Unreal that the choice of engines showed. */
function engineViews(made: Studio): () => unknown[] {
  const views = collect<GameEnginesView>(made, signal => made.ctx.gameEngines.follow(signal))
  return () => views.map(({ engines }) => engines.find(({ id }) => id === 'unreal'))
}

/** The states of the engine that the Session's Game tab showed. */
function tabViews(made: Studio): () => GodotRuntimeView[] {
  const items = collect<GodotFollowItem>(made, signal => made.ctx.godot.follow(made.agent.id, signal))
  return () => items.flatMap(item => 'runtime' in item ? [item.runtime] : [])
}

describe('the tools', () => {
  it('exist while the user builds games with Unreal, and go away with the plugin', async () => {
    const made = await studio({}, { engines: 'both' })
    expect(await offered(made)).toEqual([TOOLS, true])
    await made.unload()
    expect(await offered(made)).toEqual([[], false])
  })

  it.each(['godot', null] as const)('do not exist for the choice %s', async (engines) => {
    const made = await studio({}, { engines })
    expect(await offered(made)).toEqual([[], false])
    await made.unload()
  })

  it('come and go with the choice', async () => {
    const made = await studio({}, { engines: 'godot' })
    const chosen = vi.spyOn(made.ctx.gameEngines, 'offers')
    const choose = (...ids: GameEngineId[]): void => {
      chosen.mockImplementation(id => ids.includes(id))
      made.ctx.emit('game-engines/changed')
    }
    choose('unreal')
    expect(await offered(made)).toEqual([TOOLS, true])
    choose('godot', 'unreal')
    expect(await offered(made)).toEqual([TOOLS, true])
    choose('godot')
    expect(await offered(made)).toEqual([[], false])
  })
})

describe('the choice of engines', () => {
  it('installs what WASD Engine itself installs, and shows how far it is', async () => {
    const made = await studio()
    const views = engineViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ id: 'unreal', state: 'ready', version: '5.9.0' }) })
    expect(views()).toContainEqual({ id: 'unreal', state: 'installing', version: '5.9', progress: { phase: 'preparing' } })
    expect(await made.ctx.gameEngines.installEngine('unreal', going)).toEqual({ id: 'unreal', state: 'ready', version: '5.9.0' })
  })

  it('shows an engine that is not prepared while the user does not build with it', async () => {
    const made = await studio({}, { engines: 'godot' })
    const views = engineViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ id: 'unreal', state: 'missing', version: '5.9' }) })
  })

  it('waits for the engine that the user installs, and shows why preparing it failed', async () => {
    const made = await studio({ plugin: { exitCode: 1, stdout: 'x: error: broken\n' } }, { config: { checkIntervalMs: 1000 }, engineFolder: 'later' })
    const views = engineViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ id: 'unreal', state: 'missing', version: '5.9', needs: 'engine' }) })
    await rename(made.engine.root, join(made.folder, 'later'))
    await vi.waitFor(() => {
      expect(views().at(-1)).toEqual({
        id: 'unreal', state: 'failed', version: '5.9', message: 'WASD Engine\'s plugin for Unreal Engine 5.9.0 did not compile:\nx: error: broken',
      })
    }, { timeout: 10_000 })
  }, 20_000)

  it('shows why it cannot look for the engine, and goes on at the next try', async () => {
    const made = await studio({}, { engines: 'godot', engineFolder: 'later' })
    // A folder in the place of the file that names the engine's build cannot be read.
    await mkdir(join(made.folder, 'later', 'Engine', 'Binaries', 'Mac', 'UnrealEditor.version'), { recursive: true })
    const views = engineViews(made)
    await vi.waitFor(() => {
      expect(views().at(-1)).toEqual({
        id: 'unreal', state: 'failed', version: '5.9', message: expect.stringMatching(/^WASD Engine could not look for Unreal Engine: EISDIR/u) as string,
      })
    })
    await rm(join(made.folder, 'later'), { recursive: true })
    expect(await made.ctx.gameEngines.installEngine('unreal', going)).toEqual({ id: 'unreal', state: 'missing', version: '5.9', needs: 'engine' })
  })

  it('copies its plugin\'s source again after it could not', async () => {
    const made = await studio({}, { engines: 'godot' })
    const copies = join(made.folder, 'unreal', 'payload')
    // A file in the place of the folder for the copies.
    await writeFiles(join(made.folder, 'unreal'), { payload: '' })
    expect(await made.ctx.gameEngines.installEngine('unreal', going)).toMatchObject({ id: 'unreal', state: 'failed' })
    await rm(copies)
    expect(await made.ctx.gameEngines.installEngine('unreal', going)).toEqual({ id: 'unreal', state: 'ready', version: '5.9.0' })
  })

  it('says that other computers do not run it', async () => {
    const made = await studio({}, { computer: { platform: 'darwin', arch: 'x64' } })
    expect(await made.ctx.gameEngines.installEngine('unreal', going)).toEqual({ id: 'unreal', state: 'unsupported', version: '5.9' })
    const message = 'WASD Engine runs Unreal Engine on Macs with Apple silicon and on Windows PCs with an Intel or AMD processor.'
    expect(text(await made.call('unreal_project', { name: 'Race', template: 'blank' }))).toBe(`Error: ${message}`)
    const views = tabViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ kind: 'unreal', state: 'unsupported', message }) })
  })
})

describe('the Game tab', () => {
  it('shows Unreal for a Session whose folder holds its project, and runs it with sound and the default size', async () => {
    const made = await studio({}, { engines: 'both' })
    await writeFiles(made.work, { 'Race.uproject': '{}', 'Config/DefaultEngine.ini': '[/Script/EngineSettings.GameMapsSettings]\nGameDefaultMap=/Game/Start.Start\n' })
    made.ctx.provide('sessionController', { resolveAgent: () => Promise.resolve({ agent: made.agent }) } as never)
    const views = tabViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ kind: 'unreal', state: 'ready', version: '5.9.0', windowless: true, commandModifier: 'meta' }) })
    const run = await made.ctx.godot.run(made.agent.id, {}, going)
    expect(run).toMatchObject({ muted: false, projectName: 'Race', runtime: 'unreal' })
    const started = async (): Promise<readonly string[] | undefined> => (await made.records()).find(({ program }) => program === 'UnrealEditor-Cmd')?.args
    await vi.waitFor(async () => { expect(await started()).toBeDefined() })
    const args = await started()
    expect(args).toEqual(expect.arrayContaining(['-ResX=1280', '-ResY=720']))
    expect(args!.some(arg => arg.includes('nosound'))).toBe(false)
    expect(text(await made.call('unreal_stop'))).toBe('Stopped the game.')
  })

  it('shows what is missing, and installs it on request', async () => {
    const made = await studio({ xcode: '' })
    await writeFiles(made.work, { 'Race.uproject': '{}' })
    const views = tabViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toMatchObject({ kind: 'unreal', state: 'missing', message: expect.stringContaining('needs Xcode') as string }) })
    await made.configure({ plugin: { exitCode: 1, stdout: 'x: error: broken\n' } })
    const view = await made.ctx.godot.installRuntime('unreal', going)
    expect(view).toMatchObject({ kind: 'unreal', state: 'failed', message: expect.stringContaining('did not compile') as string })
    expect(views().map(({ state }) => state)).toContain('installing')
  })
})

describe('a Windows PC', () => {
  it('waits for Visual Studio, then makes, plays, edits, and packages a game as a Mac does', async () => {
    const made = await studio({ visualStudio: [] }, { system: 'windows', config: { checkIntervalMs: 1000 } })
    const views = engineViews(made)
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ id: 'unreal', state: 'missing', version: '5.9', needs: 'visualStudio' }) })
    await made.configure({})
    await vi.waitFor(() => { expect(views().at(-1)).toEqual({ id: 'unreal', state: 'ready', version: '5.9.0' }) }, { timeout: 10_000 })
    expect(text(await made.call('unreal_project', { name: 'Race', template: 'third_person', cpp: true }))).toContain('Race')
    const tab = tabViews(made)
    await vi.waitFor(() => { expect(tab().at(-1)).toEqual({ kind: 'unreal', state: 'ready', version: '5.9.0', windowless: true, commandModifier: 'ctrl' }) })
    const before = (await made.programs()).length
    expect(text(await made.call('unreal_run'))).toContain('Race runs in Unreal Engine 5.9.0')
    expect(text(await made.call('unreal_python', { code: '1', save: false }))).toBe('The code ran.')
    expect(text(await made.call('unreal_package'))).toBe(`Packaged the game: ${join(`${made.work} builds`, 'Race', 'Game.exe')}`)
    expect((await made.programs()).slice(before)).toEqual([
      'UnrealBuildTool.dll', 'UnrealEditor-Cmd.exe', 'UnrealBuildTool.dll', 'UnrealEditor-Cmd.exe', 'AutomationTool.dll',
    ])
  }, 20_000)
})

describe('Epic\'s license', () => {
  it('has none to accept on a Windows PC, which uses the Unreal Engine that the user installed', async () => {
    const made = await studio({}, { system: 'windows' })
    await expect(made.ctx.gameEngines.acceptTerms('unreal', EPIC_TERMS.version, going)).rejects.toThrow('WASD Engine has no build of Unreal Engine of its own for this computer.')
  })
})

describe('a build', () => {
  it('waits until the editor that the changed code outdates has ended', async () => {
    const made = await studio()
    await made.call('unreal_project', { name: 'Race', template: 'third_person', cpp: true })
    const events = async (): Promise<readonly string[]> => (await made.records()).flatMap(({ program, editor, request }) => {
      if (program !== undefined) return [program]
      return editor !== undefined && request?.type === 'quit' ? ['quit'] : []
    })
    for (const build of ['unreal_run', 'unreal_package']) {
      await made.call('unreal_python', { code: '1', save: false })
      const before = (await events()).length
      // The file's time is after the editor's last call, whatever the file system's resolution.
      await new Promise(resolve => setTimeout(resolve, 20))
      await writeFiles(made.work, { 'Source/Race/Racer.cpp': '// changed' })
      await made.call(build)
      expect((await events()).slice(before, before + 2)).toEqual(['quit', build === 'unreal_run' ? 'UnrealBuildTool.dll' : 'AutomationTool.dll'])
    }
  })
})

describe('the compiled plugin', () => {
  it('is the folder of the app\'s own source', async () => {
    const made = await studio()
    await made.call('unreal_project', { name: 'Race', template: 'blank' })
    const { args } = (await made.records()).find(({ program }) => program === 'AutomationTool.dll')!
    expect(args![0]).toBe('BuildPlugin')
    expect(args![1]).toMatch(new RegExp(`^-Plugin=${join(made.folder, 'unreal', 'plugin')}/\\.build-\\w+/source/WasdEngine\\.uplugin$`, 'u'))
  })
})

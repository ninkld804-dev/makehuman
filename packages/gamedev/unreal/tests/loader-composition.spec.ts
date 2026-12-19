/**
 * REAL-composition proof: a test-only `cordis.yml` boots the model, Session, tool, prompt, Agent, agent loop,
 * filesystem, working directory, attachment, subprocess, and Typert rows and the shipped `game-engines`, `godot`, and
 * `unreal` rows through the vendored Loader, with stand-ins for Unreal Engine and Apple's developer tools. For a user
 * who chose Unreal, a scripted model that sees images has the Unreal section and tools in its request, makes a project
 * and plays its game, and receives the report and the picture. Without a choice, as in a new profile, the model has
 * neither.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context, FiberState } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import * as AgentRegistry from '@deepseek-ai/dsh-agent'
import * as AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import * as LocalAttachments from '@deepseek-ai/dsh-attachment-local'
import * as LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as GameEngines from '@deepseek-ai/dsh-game-engines'
import * as Godot from '@deepseek-ai/dsh-godot'
import * as Llm from '@deepseek-ai/dsh-llm'
import { createUserMessage, type GenerateOptions, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import * as SessionProjection from '@deepseek-ai/dsh-session-projection'
import * as SessionStore from '@deepseek-ai/dsh-session-store'
import * as SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as Tools from '@deepseek-ai/dsh-tools'
import * as TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import sharp from 'sharp'
import { describe, expect, it, onTestFinished } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as Unreal from '../src/index.ts'
import { COMPUTERS, fakeToolsRuntime, installFakeUnreal, onComputer, type FakeUnreal } from './fake-unreal.ts'
import { scratch } from './scratch.ts'

/** The fork's overlay that inserts the shipped rows of the game tools. */
const GAME_TOOLS_OVERLAY = fileURLToPath(new URL('../../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml', import.meta.url))

/** A shipped row of the game tools, with more configuration for this computer. */
function shippedRow(id: string, config: object): EntryOptions {
  const row = loadOverlayPatches('unreal', GAME_TOOLS_OVERLAY).flatMap(patch => patch.insert ?? []).find(entry => entry.id === id)
  if (row === undefined) throw new Error(`the game tools overlay has no row ${id}`)
  return { ...row, config: { ...row.config as object, ...config } }
}

/** A scripted model that takes images, so a tool result's picture reaches it. */
class SeeingAdapter extends MockAdapter {
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { ...await super.resolveModel(provider, model), inputModalities: ['text', 'image'] }
  }
}

/** One booted composition. */
interface Booted extends FakeUnreal {
  readonly ctx: Context
  /** The Agents' working directory. */
  readonly work: string
}

/**
 * Boot the test composition through the Loader.
 * @param choice - the profile's saved choice of engines, if any.
 * @returns the context, the stand-ins, and the working directory.
 */
async function boot(choice: object): Promise<Booted> {
  onComputer(COMPUTERS.mac)
  const folder = await scratch()
  const unreal = await installFakeUnreal(folder)
  await sharp({ create: { width: 64, height: 36, channels: 3, background: '#ff0000' } }).jpeg().toFile(join(folder, 'picture.jpg'))
  const work = join(folder, 'game')
  await mkdir(work)
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', Llm],
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionData],
    ['@deepseek-ai/dsh-session-projection', SessionProjection],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', Tools],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop],
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-working-directory', WorkingDirectory],
    ['@deepseek-ai/dsh-attachment-local', LocalAttachments],
    ['@deepseek-ai/dsh-subprocess-local', { default: fakeToolsRuntime(folder) }],
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-game-engines', GameEngines],
    ['@deepseek-ai/dsh-godot', Godot],
    ['@deepseek-ai/dsh-unreal', Unreal],
  ])
  // JSON is YAML, so each configuration and the shipped rows keep their exact values.
  const rows: object[] = [
    { name: '@deepseek-ai/dsh-llm' },
    { name: '@deepseek-ai/dsh-session-store' },
    { name: '@deepseek-ai/dsh-session-data-persisted' },
    { name: '@deepseek-ai/dsh-session-projection' },
    { name: '@deepseek-ai/dsh-system-prompt' },
    { name: '@deepseek-ai/dsh-tools' },
    { name: '@deepseek-ai/dsh-tool-registry-native' },
    { name: '@deepseek-ai/dsh-agent' },
    { name: '@deepseek-ai/dsh-agent-loop', config: { agents: [] } },
    { name: '@deepseek-ai/dsh-fs-local', config: { cwd: work } },
    { name: '@deepseek-ai/dsh-working-directory', config: { defaultDirectory: work } },
    { name: '@deepseek-ai/dsh-attachment-local', config: { dshHome: join(folder, 'home') } },
    { name: '@deepseek-ai/dsh-subprocess-local' },
    { name: '@deepseek-ai/dsh-typert-registry' },
    shippedRow('game-engines', choice),
    // A start of a game needs this much free memory, which the computer that runs the specs may lack.
    shippedRow('godot', { minAvailableMemoryBytes: 0 }),
    shippedRow('unreal', { engineRoot: unreal.engine.root }),
  ]
  const config = join(folder, 'cordis.yml')
  await writeFile(config, rows.map(row => `- ${JSON.stringify(row)}\n`).join(''))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.baseUrl = `${pathToFileURL(folder).href}/`
  ctx.provide('dshHomePath', (...parts: string[]) => join(folder, 'home', ...parts))
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  // Entry trees call only the module loader's `import`; this one answers from the test's own imports.
  Reflect.set(ctx.loader, 'internal', {
    version: 'v2',
    import: (specifier: string): Promise<unknown> => modules.has(specifier)
      ? Promise.resolve(modules.get(specifier))
      : Promise.reject(new Error(`unexpected Loader import: ${specifier}`)),
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(({ fiber }) => fiber?.state !== FiberState.ACTIVE).map(({ options }) => options.name)).toEqual([])
  return { ...unreal, ctx, work }
}

/** The text and the kinds of content in a request's last message of one role. */
function lastMessage(request: GenerateOptions | undefined, role: 'system' | 'tool'): { readonly text: string; readonly types: readonly string[] } {
  const content = request?.messages.findLast(message => message.role === role)?.content ?? []
  const blocks = typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content
  return { text: blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'), types: blocks.map(({ type }) => type) }
}

/** Run one turn of a Session with a scripted model. */
async function turn({ ctx, work }: Booted, script: ConstructorParameters<typeof MockAdapter>[0]): Promise<GenerateOptions[]> {
  const model = new SeeingAdapter(script)
  ctx.llm.registerAdapter(['mock'], model)
  const { agent } = await ctx.agents.create({
    sessionId: SessionId('loader-unreal'), meta: { cwd: work }, agentOptions: { provider: 'mock', model: 'mock' },
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Make a racing game.' }], source: { kind: 'user' } }))
  await Promise.resolve()
  await agent.whenIdle()
  return model.requests
}

/** The engines whose tools a request offers. */
const engines = (request: GenerateOptions | undefined): readonly string[] =>
  ['godot', 'unreal'].filter(engine => request?.tools?.some(({ name }) => name === `${engine}_run`))

describe('Unreal in a Loader-booted composition', () => {
  it('makes and plays a game for a user who chose it', async () => {
    const booted = await boot({ engines: 'unreal' })
    const requests = await turn(booted, [
      toolCallResponse('unreal-1', 'unreal_project', { name: 'Race', template: 'third_person' }),
      toolCallResponse('unreal-2', 'unreal_play', { steps: [{ label: 'drive', events: [{ key: 'W', hold: 1 }], shot: true }] }),
      textResponse('The game runs.'),
    ])
    expect(requests).toHaveLength(3)
    expect(engines(requests[0])).toEqual(['unreal'])
    expect(lastMessage(requests[0], 'system').text).toContain('# Unreal Engine\nThe unreal_* tools make, edit, run, and test Unreal Engine 5.9 games')
    expect(lastMessage(requests[1], 'tool').text).toBe(
      `Created ${booted.work}/Race.uproject. Its game opens /Game/ThirdPerson/Lvl_ThirdPerson. Run it with unreal_run.`)
    const played = lastMessage(requests[2], 'tool')
    expect(played.text).toContain('Started the game.\n1. drive: done, shot 1')
    expect(played.types).toEqual(['text', 'image'])
    // The plugin is compiled into the row's own data folder, and the game ends with the composition.
    const { args = [] } = (await booted.records()).findLast(({ program }) => program === 'UnrealEditor-Cmd')!
    expect(args.find(arg => arg.startsWith('-PLUGIN='))).toContain(join(booted.folder, 'home', 'unreal', 'plugin'))
  })

  it('offers no Unreal before the user chose', async () => {
    const booted = await boot({})
    const [request] = await turn(booted, [textResponse('Hello.')])
    expect(engines(request)).toEqual(['godot'])
    expect(lastMessage(request, 'system').text).not.toContain('Unreal')
    expect(await booted.programs()).not.toContain('AutomationTool.dll')
  })
})

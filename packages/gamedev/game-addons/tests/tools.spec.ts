/**
 * The `game_addons` tool as the Session's agent calls it through the real tool runtime and executor, with an approval
 * service under the `ask` policy that records every question: the agent installs and removes add-ons without one. Its
 * searches keep to the application a query names and give every match of filters alone, in full in every project when
 * the descriptions fit, its guides and declaration lists stay within the result limit, a call with several ids installs
 * them with one import, or says why it left the import to godot_run, or joins their guides or declaration lists within
 * `batchChars`, a project that api names must resolve, and its failures carry their class and code.
 */
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type Model } from '@deepseek-ai/dsh-agent'
import { createInboxStub, createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as TimeoutPolicy from '@deepseek-ai/dsh-tool-call-timeout-policy'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime, { type ToolErrorInfo, type ToolExecutionResult, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadCatalog, loadGuides } from '../src/catalog.ts'
import { BACKUPS_DIR, GameAddonManager } from '../src/manager.ts'
import { MCP_WORDING } from '../src/mcp.ts'
import { lockRecord } from '../src/record.ts'
import { gameAddonToolDefinition, SESSION_WORDING, TOOL_NAME, type GameAddonToolWording } from '../src/tools.ts'
import { editableCatalogEntries, fakeDownloads, guideText, scratch, URLS, writeCatalog, writeProject, type Scratch } from './fixtures.ts'

let dir: Scratch | undefined
let ctx: Context | undefined

/** The `resultChars` of the plugin's default Config, which the tool of these specs keeps its results within. */
const RESULT_CHARS = 8192

/** The `batchChars` of the plugin's default Config, which bounds a result that joins several add-ons. */
const BATCH_CHARS = 40_000

afterEach(async () => {
  vi.useRealTimers()
  await ctx?.fiber.dispose()
  ctx = undefined
  await dir?.cleanup()
  dir = undefined
})

interface Setup {
  readonly manager: GameAddonManager
  readonly project: string
  readonly agent: Agent
  readonly downloads: string[]
  /** Every question the approval service received. */
  readonly asked: ApprovalRequest[]
  /** Ids of the add-ons the user turned off; the manager reads it at every call. */
  readonly off: Set<string>
  /** The project folder of each import of the project, in order. */
  readonly imports: string[]
}

/**
 * What a test changes in the catalog folder before it loads, the guides that go with the add-ons, `batchChars`, the
 * import of the project, and the downloads.
 */
interface SetupOptions {
  readonly catalog?: (catalogDir: string) => Promise<void>
  readonly guides?: (root: string) => Promise<readonly string[]>
  /** The tool's `batchChars`; default {@link BATCH_CHARS}. */
  readonly batchChars?: number
  /** What each import of the project reports; default one parse error, and null for no Godot runtime. */
  readonly importIssues?: readonly string[] | null
  /** Runs before each download with its URL and signal, as a download that lasts until the call runs out of time. */
  readonly onDownload?: (url: string, signal: AbortSignal) => Promise<void>
  /** Runs as each import of the project starts, with its signal, as an import that lasts until the call runs out of time. */
  readonly onImport?: (signal: AbortSignal) => Promise<void>
}

async function setup(wording: GameAddonToolWording = SESSION_WORDING, options: SetupOptions = {}): Promise<Setup> {
  dir = await scratch('tools')
  const catalogDir = await writeCatalog(dir.root)
  await options.catalog?.(catalogDir)
  const catalog = await loadCatalog(catalogDir)
  const guides = await loadGuides(await options.guides?.(dir.root) ?? [], catalog)
  const project = await writeProject(join(dir.root, 'work', 'game'))
  const downloads = fakeDownloads()
  const off = new Set<string>()
  const imports: string[] = []
  const manager = new GameAddonManager({
    catalog,
    downloads: {
      cacheDir: join(dir.root, 'archives'),
      fetch: async (url, signal) => {
        await options.onDownload?.(url, signal)
        return await downloads.fetch(url, signal)
      },
    },
    blenderStore: join(dir.root, 'store'),
    assetsDir: join(dir.root, 'assets'),
    importProject: async (projectDir, signal) => {
      imports.push(projectDir)
      await options.onImport?.(signal)
      const issues = options.importIssues === undefined ? ['res://player.gd:4: Parse Error: x'] : options.importIssues
      return issues === null ? undefined : { issues }
    },
    now: () => new Date('2026-11-11T12:00:00Z'),
    changed: () => {},
    allowed: id => !off.has(id),
  })
  ctx = new Context()
  provideWorkingDirectoryFixture(ctx, join(dir.root, 'work'))
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  // The time limit that the tool declares, enforced as a Session's calls have it enforced.
  await ctx.plugin(TimeoutPolicy)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  const asked: ApprovalRequest[] = []
  ctx.provide('approval', {
    config: { policy: 'ask' },
    overrideOf: () => undefined,
    request(req: ApprovalRequest): Promise<ApprovalOutcome> {
      asked.push(req)
      return Promise.resolve('rejected')
    },
  } as never)
  ctx.tools.register(gameAddonToolDefinition({
    manager,
    guides,
    resultChars: RESULT_CHARS,
    batchChars: options.batchChars ?? BATCH_CHARS,
    project: async (requested) => {
      if (requested === undefined || requested === 'game') return project
      throw new Error(`No project.godot in ${requested}.`)
    },
  }, wording))
  const scope = ctx.plugin(() => {})
  const route = { provider: 'test', model: 'm' }
  const selection: Model = { current: () => route, select: () => {} }
  const agent: Agent = {
    id: SessionId('owner'), options: {}, session: await createUnpublishedSession(ctx, { id: SessionId('owner') }), model: selection, inbox: createInboxStub(), status: 'idle', ctx: scope.ctx,
    send: () => {}, followup: () => {}, steer: () => {}, inject: () => {}, cancel() {},
    runMaintenance: job => job(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  await ctx.agents.register(agent)
  return { manager, project, agent, downloads: downloads.requests, asked, off, imports }
}

let calls = 0

function call(state: Setup, args: Record<string, unknown>, signal = new AbortController().signal): Promise<ToolExecutionResult> {
  calls += 1
  return executeToolFixture(ctx!, { signal, callId: ToolCallId(`addons-${calls}`), name: TOOL_NAME, arguments: args, agent: state.agent })
}

function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** The class and code that a failed call records. */
function failure(result: ToolExecutionResult): ToolErrorInfo | undefined {
  return result.isError ? result.error.info : undefined
}

/** The length of a text in Unicode code points. */
function codePoints(value: string): number {
  return Array.from(value).length
}

/** Wait until a signal fires, then fail with its reason, as a download or a Godot import that it stops does. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true })
  })
}

/**
 * Make a call while time passes on a fake clock: once `reached` settles, as when a download or the import of the
 * project starts to wait, the clock moves on to just before the end of the time limit that the tool declares, which
 * the executor counts from before the call starts.
 * @returns the call's result.
 */
async function callUntilLimit(state: Setup, args: Record<string, unknown>, reached: Promise<void>): Promise<ToolExecutionResult> {
  const timeoutMs = ctx!.tools.get(TOOL_NAME)?.timeoutMs as number
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const pending = call(state, args)
  await reached
  await vi.advanceTimersByTimeAsync(timeoutMs - 1)
  return await pending
}

describe('game_addons', () => {
  it('tells the model what kinds of add-ons there are and to install what the game needs without asking the user', async () => {
    await setup()
    expect(ctx!.tools.get(TOOL_NAME)?.description).toBe(
      'Curated add-ons for the game, WASD Engine\'s own and third-party ones, each pinned to a version tested with this Godot (GDScript only, so Web releases keep working) or Blender: lighting, sky, weather, terrain, water, grass, scattering, roads, and dungeons; materials, effects, light shafts, mirrors, trails, fur, surface marks, and screen looks; humans, rigs, animations, a character controller, and crowds; cloth, ropes, ragdolls, vehicles, and destruction; AI, state charts, dialogue, and inventories; cameras and shake; menus, HUD, loading screens, and button prompts; 2D levels; starter kits; texture baking; and tests. '
      + 'action search without words gives the catalog\'s index, a few words on every add-on by category; with an add-on\'s id, a category, or words it says when each match helps, when to skip it, and whether the project has it. guide shows an add-on\'s usage guide, or a guide that a search without words lists; api lists the classes, signals, functions, and properties that an add-on\'s scripts declare, with their types; install adds add-ons to the project; remove takes one out of the project; list shows the project\'s add-ons. guide, api, and install take several ids in one call. '
      + 'Install an add-on yourself, without asking the user first, when the game needs what it does and Godot or Blender alone would take much longer; then tell the user what you added and its license.',
    )
  })

  it('searches the catalog with each add-on\'s presence and use', async () => {
    const state = await setup()
    const result = await call(state, { action: 'search', query: 'camera smoothing' })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe([
      '2 matching add-ons:',
      '- test-camera: Test Camera 1.2.0 (Godot, MIT, 1 KB)',
      '  Virtual cameras that follow and frame targets.',
      '  Use when: The camera must follow a moving target with smoothing.',
      '  Skip when: A fixed Camera2D is enough.',
      '  Instead of: other-camera',
      '- other-camera: Other Camera 0.1 (Godot, MIT, 1 KB)',
      '  Another camera add-on.',
      '  Use when: Never in tests.',
      '  Instead of: test-camera',
      '  Required credit: Other Camera by Other',
      'Read one with action guide, or install it with action install.',
    ].join('\n'))
    expect(text(await call(state, { action: 'search', query: 'zzz' }))).toBe('No catalog add-on matches. Search with other words, or without a query for the catalog\'s index; Godot and Blender may already do this without an add-on.')
    expect(text(await call(state, { action: 'search', host: 'blender', project: 'elsewhere' }))).toContain('- test-rig: Test Rig 5.2.3 (Blender, GPL-2.0-or-later, ships inside Blender)\n')
  })

  it('gives the catalog\'s index for a search without words or filters, with what the project has', async () => {
    const state = await setup()
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    expect(text(await call(state, { action: 'search' }))).toBe([
      `The catalog's 4 add-ons for ${state.project}, under their categories, with what each is for:`,
      'Environment: lighting, sky, weather, terrain, water, grass, trees, scattering, roads, dungeons, level layout (environment)',
      '- test-trees (Blender): procedural low-poly trees',
      'Characters: humans, rigs, animation clips, movement, faces, crowds (characters)',
      '- test-rig (Blender): control rigs for characters',
      'Camera and game feel (camera)',
      '- other-camera: another camera add-on',
      '- test-camera: cameras that follow and frame targets [installed]',
      'Search with an add-on\'s id, a category, or words for when it helps, when to skip it, its size, license, and conflicts; read its guide with action guide, or install it with action install.',
    ].join('\n'))
    // Blank words are no words.
    expect(text(await call(state, { action: 'search', query: '  ' }))).toContain('under their categories')
  })

  it('describes one add-on for its id, and a category\'s add-ons for the category', async () => {
    const state = await setup()
    const named = text(await call(state, { action: 'search', query: 'other-camera' }))
    expect(named).toContain('1 matching add-on:\n- other-camera: Other Camera 0.1')
    expect(named).not.toContain('- test-camera:')
    const category = text(await call(state, { action: 'search', category: 'camera' }))
    expect(category).toContain('2 matching add-ons:')
    expect(category).not.toContain('test-trees')
    expect(text(await call(state, { action: 'search', category: 'testing' }))).toContain('No catalog add-on matches.')
  })

  it('keeps to the add-ons of the application that a query names, and gives the index for a query of common words alone', async () => {
    const state = await setup()
    for (const query of ['blender', 'blender add-ons', 'Blender addons', 'an add-on for Blender']) {
      const blender = text(await call(state, { action: 'search', query }))
      expect(blender, query).toMatch(/^2 matching add-ons:\n- test-rig: Test Rig 5\.2\.3 \(Blender,/u)
      expect(blender, query).toContain('\n- test-trees: Test Trees 2.0.0 (Blender,')
      expect(blender, query).not.toContain('camera')
    }
    const godot = text(await call(state, { action: 'search', query: 'godot plugin' }))
    expect(godot).toMatch(/^2 matching add-ons:\n- other-camera: /u)
    expect(godot).toContain('\n- test-camera: ')
    // Beside words that rank, the application still filters, and an explicit host wins over the query's.
    expect(text(await call(state, { action: 'search', query: 'blender rigging' }))).toMatch(/^1 matching add-on:\n- test-rig: /u)
    expect(text(await call(state, { action: 'search', query: 'blender camera' }))).toContain('No catalog add-on matches.')
    expect(text(await call(state, { action: 'search', host: 'godot', query: 'blender' }))).toMatch(/^2 matching add-ons:\n- other-camera: /u)
    // A query of common words, or one that names both applications, narrows nothing.
    for (const query of ['game', 'add-ons', 'a plugin for my game', 'godot blender']) {
      expect(text(await call(state, { action: 'search', query })), query).toMatch(/^The catalog's 4 add-ons for .*, under their categories/u)
    }
  })

  /** The numbers of the camera add-ons that {@link manyCameras} adds. */
  const CAMERA_NUMBERS = Array.from({ length: 12 }, (_, index) => index + 1)

  /** Twelve more camera add-ons, each described at the lengths the catalog allows, more than one result describes. */
  async function manyCameras(catalogDir: string): Promise<void> {
    for (const number of CAMERA_NUMBERS) {
      const id = `camera-${String(number)}`
      const entry = editableCatalogEntries()['other-camera'] as Record<string, unknown>
      delete entry.conflicts
      delete entry.credit
      Object.assign(entry, {
        id,
        title: `Camera ${String(number)}`,
        summary: 'Frames a moving target with smoothing and dead zones, '.repeat(4).slice(0, 200),
        useWhen: 'The camera must follow a moving target and keep it framed, '.repeat(6).slice(0, 300),
        avoidWhen: 'A fixed camera or one Camera3D child of the player is enough, '.repeat(6).slice(0, 300),
        godot: { addonDir: `camera_${String(number)}`, plugin: 'plugin.cfg' },
      })
      await mkdir(join(catalogDir, id))
      await writeFile(join(catalogDir, id, 'addon.json'), `${JSON.stringify(entry, null, 2)}\n`)
      await writeFile(join(catalogDir, id, 'SKILL.md'), guideText(id))
    }
  }

  it('gives every match of a search with filters alone, in full when they fit in one result and else under their category', async () => {
    const state = await setup(SESSION_WORDING, { catalog: manyCameras })
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    const cameras = text(await call(state, { action: 'search', category: 'camera' }))
    expect(cameras).toBe([
      `The 14 matching add-ons for ${state.project}, too many to describe in one result, under their categories, with what each is for:`,
      'Camera and game feel (camera)',
      // The catalog orders add-ons by title.
      ...[...CAMERA_NUMBERS].sort((a, b) => `Camera ${String(a)}`.localeCompare(`Camera ${String(b)}`, 'en')).map(number => `- camera-${String(number)}: another camera add-on`),
      '- other-camera: another camera add-on',
      '- test-camera: cameras that follow and frame targets [installed]',
      'Search with an add-on\'s id, or add words, for when it helps, when to skip it, its size, license, and conflicts; read its guide with action guide, or install it with action install.',
    ].join('\n'))
    // The matches in full would not fit, so none of them comes in full.
    expect(codePoints(cameras)).toBeLessThanOrEqual(RESULT_CHARS)
    expect(text(await call(state, { action: 'search', stage: 'prototype' }))).toMatch(/^1 matching add-on:\n- test-camera: Test Camera 1\.2\.0 \(Godot, MIT, 1 KB\) \[installed\]\n/u)
    const blender = text(await call(state, { action: 'search', host: 'blender' }))
    expect(blender).toMatch(/^2 matching add-ons:\n- test-rig: /u)
    // Words to rank by still give the best matches in full.
    expect(text(await call(state, { action: 'search', category: 'camera', query: 'camera' }))).toMatch(/^The best 8 of 14 matching add-ons; narrow the search/u)
  })

  it('describes the matches of filters alone in full in every project, with a note on each that the project has when the notes fit, else a count', async () => {
    const state = await setup()
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    /** The camera category's search result within a result limit, outside a project or in the setup's. */
    const search = async (limit: number, project?: string): Promise<string> => {
      const definition = gameAddonToolDefinition({
        manager: state.manager,
        guides: new Map(),
        resultChars: limit,
        batchChars: BATCH_CHARS,
        project: () => project === undefined ? Promise.reject(new Error('No project.')) : Promise.resolve(project),
      }, SESSION_WORDING)
      const value = await definition.execute({ action: 'search', category: 'camera' }, { signal: new AbortController().signal } as ToolRunContext) as JsonValue
      return definition.output.render({}, value).map(block => block.type === 'text' ? block.text : '').join('')
    }
    const outside = await search(RESULT_CHARS)
    const lines = outside.split('\n')
    expect(lines[0]).toBe('2 matching add-ons:')
    const noted = outside.replace('- test-camera: Test Camera 1.2.0 (Godot, MIT, 1 KB)\n', '- test-camera: Test Camera 1.2.0 (Godot, MIT, 1 KB) [installed]\n')
    expect(noted).not.toBe(outside)
    expect(await search(codePoints(noted), state.project)).toBe(noted)
    // Where the note does not fit, one line counts what the project has, and the descriptions stay whole.
    expect(await search(codePoints(noted) - 1, state.project)).toBe([...lines.slice(0, -1), 'This project has 1 of them, which action list names.'].join('\n'))
    expect(await search(codePoints(noted) - 1)).toBe(outside)
    // Where the descriptions do not fit, every project gets the matches by cue.
    expect(await search(codePoints(outside))).toBe(outside)
    expect(await search(codePoints(outside) - 1)).toMatch(/^The 2 matching add-ons, too many to describe in one result/u)
    expect(await search(codePoints(outside) - 1, state.project)).toMatch(/^The 2 matching add-ons for .+, too many to describe/u)
  })

  it('shows a guide, noting when the project does not have the add-on yet', async () => {
    const state = await setup()
    expect(text(await call(state, { action: 'guide', id: 'test-trees' }))).toBe('Test Trees is not in this project; install it before following this guide.\n\n# test-trees\n\nUse it like this.')
    const noId = await call(state, { action: 'guide' })
    expect(text(noId)).toContain('action guide needs id')
    expect(failure(noId)).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
  })

  it('shows the guide of an add-on that the project has in another version after the versions and the calls that list its copy and replace it', async () => {
    const state = await setup()
    await call(state, { action: 'install', id: 'test-camera' })
    // As WASD Engine recorded the add-on that an earlier catalog installed, which the developer then changed.
    await lockRecord(state.project, async (record) => {
      await record.write(record.entries.map(entry => ({ ...entry, version: '1.1.0' })))
    }, new AbortController().signal)
    await writeFile(join(state.project, 'addons', 'test_camera', 'own.gd'), 'extends Node\n')
    const declared = 'Its classes, signals, functions, and properties with their types: game_addons action api, id test-camera.'
    expect(text(await call(state, { action: 'guide', id: 'test-camera' }))).toBe([
      `This project has Test Camera 1.1.0; this guide is for 1.2.0. game_addons action api, id test-camera, lists what the project's copy declares; action install, id test-camera, replaces 1.1.0 with 1.2.0 and keeps the old folder, with any changes made in it, in ${BACKUPS_DIR}/test-camera/.`,
      '# test-camera\n\nUse it like this.',
      declared,
    ].join('\n\n'))
    // The update does what the guide said.
    expect(text(await call(state, { action: 'install', id: 'test-camera' }))).toContain(`The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/2026-11-11T12-00-00.000Z/addons/test_camera.`)
    expect(await readFile(join(state.project, BACKUPS_DIR, 'test-camera', '2026-11-11T12-00-00.000Z', 'addons', 'test_camera', 'own.gd'), 'utf8')).toBe('extends Node\n')
    expect(text(await call(state, { action: 'guide', id: 'test-camera' }))).toBe(`# test-camera\n\nUse it like this.\n\n${declared}`)
  })

  /** A Blender guide that links a file of its folder and names a Blender tool as a Session lists it. */
  async function linkingGuide(catalogDir: string): Promise<void> {
    await writeFile(join(catalogDir, 'test-trees', 'SKILL.md'), guideText('test-trees', '\n\nRun it with `mcp__wasd_blender__execute_python`; the kinds are in [references/kinds.md](references/kinds.md).'))
    await mkdir(join(catalogDir, 'test-trees', 'references'))
    await writeFile(join(catalogDir, 'test-trees', 'references', 'kinds.md'), '# Kinds\n\nOak and birch; preview them with `mcp__wasd_blender__render_preview`.\n')
  }

  it('shows a guide with the files of its folder that it links, which its reader cannot open through the link', async () => {
    const state = await setup(SESSION_WORDING, { catalog: linkingGuide })
    expect(text(await call(state, { action: 'guide', id: 'test-trees' }))).toBe([
      'Test Trees is not in this project; install it before following this guide.',
      '# test-trees',
      'Use it like this.',
      'Run it with `mcp__wasd_blender__execute_python`; the kinds are in [references/kinds.md](references/kinds.md).',
      'The file references/kinds.md, which this guide links:',
      '# Kinds',
      'Oak and birch; preview them with `mcp__wasd_blender__render_preview`.',
    ].join('\n\n'))
  })

  /** The start of the test trees' guide result, before the files it links: the note on its absence and its text. */
  const TREES_HEAD = 'Test Trees is not in this project; install it before following this guide.\n\n# test-trees\n\nUse it like this.'

  /** A guide that links a short file and a long one, which do not both fit beside it in one result. */
  async function longLinks(catalogDir: string): Promise<void> {
    await writeFile(join(catalogDir, 'test-trees', 'SKILL.md'), guideText('test-trees', '\n\nThe kinds are in [references/kinds.md](references/kinds.md), the bark in [references/bark.md](references/bark.md).'))
    await mkdir(join(catalogDir, 'test-trees', 'references'))
    await writeFile(join(catalogDir, 'test-trees', 'references', 'kinds.md'), 'Oak and birch; preview them with `mcp__wasd_blender__render_preview`.\n')
    await writeFile(join(catalogDir, 'test-trees', 'references', 'bark.md'), `${'Rough oak bark. '.repeat(520)}\n`)
  }

  it('keeps a guide with the files it links within the result limit, and shows a file that did not fit by its reference', async () => {
    const state = await setup(MCP_WORDING, { catalog: longLinks })
    const guide = text(await call(state, { action: 'guide', id: 'test-trees' }))
    expect(guide).toBe([
      TREES_HEAD,
      'The kinds are in [references/kinds.md](references/kinds.md), the bark in [references/bark.md](references/bark.md).',
      'The file references/kinds.md, which this guide links:',
      'Oak and birch; preview them with `blender_render_preview`.',
      'The file references/bark.md, which this guide links, did not fit in this result; read it with action guide, id test-trees, and reference references/bark.md.',
    ].join('\n\n'))
    expect(text(await call(state, { action: 'guide', id: 'test-trees', reference: 'references/bark.md' })))
      .toBe(`The file references/bark.md, which the guide test-trees links:\n\n${'Rough oak bark. '.repeat(520).trim()}`)
    expect(text(await call(state, { action: 'guide', id: 'test-trees', reference: 'references/kinds.md' })))
      .toBe('The file references/kinds.md, which the guide test-trees links:\n\nOak and birch; preview them with `blender_render_preview`.')
    const unknown = await call(state, { action: 'guide', id: 'test-trees', reference: 'references/leaves.md' })
    expect(text(unknown)).toContain('the guide test-trees links no file "references/leaves.md"; it links references/kinds.md, references/bark.md.')
    expect(failure(unknown)).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    expect(failure(await call(state, { action: 'guide', id: 'test-camera', reference: 'references/kinds.md' }))).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
  })

  it('counts the result limit in code points, keeping a linked file that fills it exactly', async () => {
    const state = await setup(SESSION_WORDING, { catalog: async (catalogDir) => {
      await writeFile(join(catalogDir, 'test-trees', 'SKILL.md'), guideText('test-trees', '\n\nThe bark is in [references/bark.md](references/bark.md).'))
      await mkdir(join(catalogDir, 'test-trees', 'references'))
      await writeFile(join(catalogDir, 'test-trees', 'references', 'bark.md'), 'Bark.\n')
    } })
    const bark = join(dir!.root, 'catalog', 'test-trees', 'references', 'bark.md')
    const shown = `${TREES_HEAD}\n\nThe bark is in [references/bark.md](references/bark.md).\n\nThe file references/bark.md, which this guide links:\n\n`
    // Each tree is one code point and two UTF-16 units, so only a count in code points lets the file in.
    const room = RESULT_CHARS - codePoints(shown)
    await writeFile(bark, '🌳'.repeat(room))
    const full = text(await call(state, { action: 'guide', id: 'test-trees' }))
    expect(full).toBe(`${shown}${'🌳'.repeat(room)}`)
    expect(codePoints(full)).toBe(RESULT_CHARS)
    await writeFile(bark, '🌳'.repeat(room + 1))
    expect(text(await call(state, { action: 'guide', id: 'test-trees' }))).toMatch(/did not fit in this result; read it with action guide, id test-trees, and reference references\/bark\.md\.$/u)
  })

  it('names the Blender tools as a connected agent calls them, in guides and in a Blender add-on\'s installation note', async () => {
    const state = await setup(MCP_WORDING, { catalog: linkingGuide })
    const guide = text(await call(state, { action: 'guide', id: 'test-trees' }))
    expect(guide).toContain('Run it with `blender_execute_python`; the kinds are in [references/kinds.md](references/kinds.md).')
    expect(guide).toContain('Oak and birch; preview them with `blender_render_preview`.')
    expect(guide).not.toContain('mcp__')
    const installed = text(await call(state, { action: 'install', id: 'test-rig' }))
    expect(installed).toContain('In each Blender Session, run `import wasd_addons; wasd_addons.enable("test-rig")` with blender_execute_python before using Test Rig.')
    expect(installed).not.toContain('mcp__')
  })

  /** A guide that goes with the add-ons, naming two of them, linking a file of its folder, and naming a Blender tool. */
  async function lookGuide(root: string): Promise<readonly string[]> {
    const folder = join(root, 'guides', 'test-look')
    await mkdir(join(folder, 'references'), { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), '---\nname: test-look\ndescription: Make a game look finished. Read it before building its look.\n---\n\n# Look\n\nFrame it with `test-camera` or `other-camera`, check it with `mcp__wasd_blender__render_preview`, and see [references/steps.md](references/steps.md).\n')
    await writeFile(join(folder, 'references', 'steps.md'), 'Light first.\n')
    return [join(folder, 'SKILL.md')]
  }

  it('lists the guides that go with the add-ons after the index, shows one by its name, and names the add-ons in it that the user turned off', async () => {
    const state = await setup(MCP_WORDING, { guides: lookGuide })
    expect(text(await call(state, { action: 'search' }))).toMatch(/install it with action install\.\nBefore the work each of these guides is for, read it with action guide and its name as id:\n- test-look: Make a game look finished\. Read it before building its look\.$/u)
    const look = await call(state, { action: 'guide', id: 'test-look' })
    expect(look.isError).toBe(false)
    expect(text(look)).toBe('# Look\n\nFrame it with `test-camera` or `other-camera`, check it with `blender_render_preview`, and see [references/steps.md](references/steps.md).\n\nThe file references/steps.md, which this guide links:\n\nLight first.')
    state.off.add('test-camera')
    expect(text(await call(state, { action: 'guide', id: 'test-look' }))).toMatch(/^The user turned off test-camera in WASD Engine's Add-ons dialog, so agents cannot use it: do its steps without it\.\n\n# Look\n/u)
    state.off.add('other-camera')
    expect(text(await call(state, { action: 'guide', id: 'test-look' }))).toMatch(/^The user turned off other-camera, test-camera in WASD Engine's Add-ons dialog, so agents cannot use them: do their steps without them\.\n\n/u)
    expect(state.asked).toEqual([])
  })

  it('installs and removes an add-on without asking the user under the ask policy, and sends the code\'s writer to its guide skill and declarations', async () => {
    const state = await setup()
    const installed = await call(state, { action: 'install', id: 'test-camera' })
    expect(installed.isError).toBe(false)
    expect(text(installed)).toBe([
      `Installed Test Camera 1.2.0 (MIT) in ${state.project}: addons/test_camera.`,
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Its guide is now the skill test-camera. Whoever writes the code that uses it reads two things first, in one message: that skill and what its scripts declare (action api, id). Do not search an add-on\'s source for names.',
    ].join('\n'))
    expect(state.downloads).toEqual([URLS.camera])
    // Its entry asks for a second import pass.
    expect(state.imports).toEqual([state.project, state.project])
    expect(text(await call(state, { action: 'list' }))).toBe([
      `${state.project} has 1 catalog add-on:`,
      '- test-camera: Test Camera 1.2.0 (Godot, MIT, 1 KB) [installed]',
      '  Virtual cameras that follow and frame targets.',
      '  Use when: The camera must follow a moving target with smoothing.',
      '  Skip when: A fixed Camera2D is enough.',
      '  Instead of: other-camera',
      '  Read before coding: its guide (the skill test-camera) and its declarations (action api, id test-camera).',
    ].join('\n'))
    // The project sets its own smoothing after the installation, which the removal keeps and names.
    const godot = join(state.project, 'project.godot')
    await writeFile(godot, (await readFile(godot, 'utf8')).replace('general/smoothing=true', 'general/smoothing=false'))
    const removed = await call(state, { action: 'remove', id: 'test-camera' })
    expect(text(removed)).toBe([
      'Removed test-camera and its project.godot entries and notice. Its files moved to the backup .wasdengine/backups/test-camera/2026-11-11T12-00-00.000Z: addons/test_camera.',
      'The project changed these project.godot settings of the add-on since its installation, so they keep the project\'s values: [test_camera] general/smoothing.',
    ].join('\n'))
    expect((await state.manager.presence(state.project)).get('test-camera')).toEqual({ state: 'absent' })
    // A Blender add-on leaves no folder in the project, so its removal moves nothing to a backup.
    expect((await call(state, { action: 'install', id: 'test-trees' })).isError).toBe(false)
    expect(text(await call(state, { action: 'remove', id: 'test-trees' }))).toBe('Removed test-trees and its project.godot entries and notice.')
    expect(state.asked).toEqual([])
  })

  it('points a connected agent to an installed add-on\'s guide and declarations through the guide and api actions, since it has no skills', async () => {
    const state = await setup(MCP_WORDING)
    expect(text(await call(state, { action: 'install', id: 'test-camera' }))).toBe([
      `Installed Test Camera 1.2.0 (MIT) in ${state.project}: addons/test_camera.`,
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Whoever writes the code that uses it reads two things first, in one message: its guide (action guide, id) and what its scripts declare (action api, id). Do not search an add-on\'s source for names.',
    ].join('\n'))
    expect(text(await call(state, { action: 'list' }))).toMatch(new RegExp(`^${state.project.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')} has 1 catalog add-on:\n- test-camera: [^]*\n  Read before coding: its guide \\(action guide, id test-camera\\) and its declarations \\(action api, id test-camera\\)\\.$`, 'u'))
    // A Blender add-on has a guide and no GDScript to list.
    expect(text(await call(state, { action: 'install', id: 'test-rig' }))).toMatch(/\nRead its guide with action guide and id test-rig before using the add-on\.$/u)
  })

  it('reports an add-on that is already installed, and leaves telling the user what was added to the guide', async () => {
    const state = await setup()
    const first = text(await call(state, { action: 'install', id: 'test-rig' }))
    expect(first).toBe([
      `Installed Test Rig 5.2.3 (GPL-2.0-or-later) in ${state.project}.`,
      'In each Blender Session, run `import wasd_addons; wasd_addons.enable("test-rig")` with mcp__wasd_blender__execute_python before using Test Rig.',
      'Its guide is now the skill test-rig; load it before using the add-on.',
    ].join('\n'))
    const again = text(await call(state, { action: 'install', id: 'test-rig' }))
    expect(again).toMatch(new RegExp(`^Test Rig 5\\.2\\.3 was already installed in ${state.project.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')}; nothing was downloaded\\.\n`, 'u'))
    for (const result of [first, again]) expect(result).not.toContain('Tell the user')
    // A Blender add-on leaves the project as it is, so nothing was imported.
    expect(state.imports).toEqual([])
    expect(state.asked).toEqual([])
  })

  /** Two Godot add-ons that need one import pass each and conflict with nothing: the other camera under other folders. */
  async function interfaceAddons(catalogDir: string): Promise<void> {
    for (const [id, title] of [['test-hud', 'Test HUD'], ['test-menu', 'Test Menu']] as const) {
      const entry = editableCatalogEntries()['other-camera'] as Record<string, unknown>
      delete entry.conflicts
      delete entry.credit
      Object.assign(entry, { id, title, category: 'interface', godot: { addonDir: id.replace('-', '_'), plugin: 'plugin.cfg' } })
      await mkdir(join(catalogDir, id))
      await writeFile(join(catalogDir, id, 'addon.json'), `${JSON.stringify(entry, null, 2)}\n`)
      await writeFile(join(catalogDir, id, 'SKILL.md'), guideText(id))
    }
  }

  it('installs several add-ons in one call with one import, reporting one that failed without stopping the others', async () => {
    const state = await setup(SESSION_WORDING, { catalog: interfaceAddons })
    const installed = await call(state, { action: 'install', ids: ['test-hud', 'nope', 'test-menu', 'test-rig', 'test-hud'] })
    expect(installed.isError).toBe(false)
    expect(text(installed)).toBe([
      `Installed 3 add-ons in ${state.project} and imported the project once.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      '- Test Menu 0.1 (MIT): addons/test_menu.',
      '- Test Rig 5.2.3 (GPL-2.0-or-later).',
      '  In each Blender Session, run `import wasd_addons; wasd_addons.enable("test-rig")` with mcp__wasd_blender__execute_python before using Test Rig.',
      'Not installed: nope: No catalog add-on has the id "nope"; search the catalog for its id.',
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Their guides are now the skills test-hud, test-menu, test-rig. Whoever writes the code that uses them reads two things first, in one message: those skills and what their scripts declare (action api, ids). Do not search an add-on\'s source for names.',
    ].join('\n'))
    expect(state.imports).toEqual([state.project])
    // Installed again, they download nothing, and the project is imported once more.
    const downloaded = [...state.downloads]
    expect(text(await call(state, { action: 'install', ids: ['test-hud', 'test-menu'] }))).toBe([
      `The 2 add-ons were already installed in ${state.project} and imported the project once.`,
      '- Test HUD 0.1 was already installed; nothing was downloaded.',
      '- Test Menu 0.1 was already installed; nothing was downloaded.',
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Their guides are now the skills test-hud, test-menu. Whoever writes the code that uses them reads two things first, in one message: those skills and what their scripts declare (action api, ids). Do not search an add-on\'s source for names.',
    ].join('\n'))
    expect(state.downloads).toEqual(downloaded)
    expect(state.imports).toEqual([state.project, state.project])
    // A call whose add-ons all fail is an error that gives each one's reason; with one add-on, it is that add-on's error.
    const none = await call(state, { action: 'install', ids: ['nope', 'none'] })
    expect(failure(none)).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_BATCH_FAILED' })
    expect(text(none)).toContain('None of the 2 add-ons was installed:\n- nope: No catalog add-on has the id "nope"; search the catalog for its id.\n- none: No catalog add-on has the id "none"; search the catalog for its id.')
    expect(failure(await call(state, { action: 'install', ids: ['nope'] }))).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_NOT_FOUND' })
    expect(state.imports).toEqual([state.project, state.project])
    expect(state.asked).toEqual([])
  })

  it('points a connected agent to the guides and declarations of the add-ons one call installed, and to the guides alone when none is a Godot add-on', async () => {
    const state = await setup(MCP_WORDING, { catalog: interfaceAddons })
    expect(text(await call(state, { action: 'install', ids: ['test-hud', 'test-menu'] }))).toBe([
      `Installed 2 add-ons in ${state.project} and imported the project once.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      '- Test Menu 0.1 (MIT): addons/test_menu.',
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Whoever writes the code that uses them reads two things first, in one message: their guides (action guide, ids) and what their scripts declare (action api, ids). Do not search an add-on\'s source for names.',
    ].join('\n'))
    expect(text(await call(state, { action: 'install', ids: ['test-rig', 'test-trees'] }))).toMatch(/\nRead their guides with action guide and ids before using the add-ons\.$/u)
  })

  it('heads a result of several add-ons by what the call changed, and sends the Session to the skills alone when none is a Godot add-on', async () => {
    const state = await setup(SESSION_WORDING, { catalog: interfaceAddons })
    const blender = text(await call(state, { action: 'install', ids: ['test-rig', 'test-trees'] }))
    expect(blender).toMatch(new RegExp(`^Installed 2 add-ons in ${state.project.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\.\n- Test Rig 5\\.2\\.3 \\(GPL-2\\.0-or-later\\)\\.\n`, 'u'))
    expect(blender).toMatch(/\nTheir guides are now the skills test-rig, test-trees; load them before using the add-ons\.$/u)
    expect(state.imports).toEqual([])
    expect(text(await call(state, { action: 'install', ids: ['test-rig', 'nope'] }))).toBe([
      `The add-on was already installed in ${state.project}.`,
      '- Test Rig 5.2.3 was already installed; nothing was downloaded.',
      '  In each Blender Session, run `import wasd_addons; wasd_addons.enable("test-rig")` with mcp__wasd_blender__execute_python before using Test Rig.',
      'Not installed: nope: No catalog add-on has the id "nope"; search the catalog for its id.',
      'Its guide is now the skill test-rig; load it before using the add-on.',
    ].join('\n'))
    expect(text(await call(state, { action: 'install', ids: ['test-hud', 'nope'] }))).toBe([
      `Installed 1 add-on in ${state.project} and imported the project once.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      'Not installed: nope: No catalog add-on has the id "nope"; search the catalog for its id.',
      'The project\'s import reported:\n- res://player.gd:4: Parse Error: x',
      'Its guide is now the skill test-hud. Whoever writes the code that uses it reads two things first, in one message: that skill and what its scripts declare (action api, id). Do not search an add-on\'s source for names.',
    ].join('\n'))
  })

  it('says when a call of several add-ons left the import to godot_run without a Godot runtime', async () => {
    const state = await setup(SESSION_WORDING, { catalog: interfaceAddons, importIssues: null })
    expect(text(await call(state, { action: 'install', ids: ['test-hud', 'test-menu'] }))).toBe([
      `Installed 2 add-ons in ${state.project}.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      '- Test Menu 0.1 (MIT): addons/test_menu.',
      'No Godot runtime is installed, so the project was not imported; godot_run imports it once Godot is installed.',
      'Their guides are now the skills test-hud, test-menu. Whoever writes the code that uses them reads two things first, in one message: those skills and what their scripts declare (action api, ids). Do not search an add-on\'s source for names.',
    ].join('\n'))
  })

  it('names what a call of several add-ons installed when its time runs out during a download, before the executor\'s time limit would replace the result, and fails with its own time limit when it installed nothing', async () => {
    let downloading!: () => void
    let reached = new Promise<void>((resolve) => { downloading = resolve })
    const state = await setup(SESSION_WORDING, {
      catalog: interfaceAddons,
      onDownload: async (url, signal) => {
        if (url !== URLS.camera) return
        // The camera's archive downloads until the call's time runs out.
        downloading()
        await untilAborted(signal)
      },
    })
    const result = await callUntilLimit(state, { action: 'install', ids: ['test-hud', 'test-camera', 'test-trees'] }, reached)
    const late = 'The call ran out of time; install the add-ons that it did not install in another call.'
    expect([result.isError, text(result)]).toEqual([false, [
      `Installed 1 add-on in ${state.project}.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      `Not installed: test-camera: ${late}`,
      `Not installed: test-trees: ${late}`,
      'The call was stopped before it imported the project; godot_run imports it.',
      'Its guide is now the skill test-hud. Whoever writes the code that uses it reads two things first, in one message: that skill and what its scripts declare (action api, id). Do not search an add-on\'s source for names.',
    ].join('\n')])
    expect(state.imports).toEqual([])
    vi.useRealTimers()
    reached = new Promise<void>((resolve) => { downloading = resolve })
    const none = await callUntilLimit(state, { action: 'install', id: 'test-camera' }, reached)
    expect([failure(none), text(none)]).toEqual([{ name: 'GameAddonError', code: 'GAME_ADDON_TIMED_OUT' }, expect.stringContaining(late)])
  })

  it('names what a call installed when its time runs out during the import of the project', async () => {
    let importing!: () => void
    const reached = new Promise<void>((resolve) => { importing = resolve })
    const state = await setup(SESSION_WORDING, {
      catalog: interfaceAddons,
      onImport: async (signal) => {
        // The import lasts until the call's time runs out, which ends it as it ends a Godot import that waits for its turn.
        importing()
        await untilAborted(signal)
      },
    })
    const result = await callUntilLimit(state, { action: 'install', ids: ['test-hud', 'test-menu'] }, reached)
    expect([result.isError, text(result)]).toEqual([false, [
      `Installed 2 add-ons in ${state.project}.`,
      '- Test HUD 0.1 (MIT): addons/test_hud.',
      '- Test Menu 0.1 (MIT): addons/test_menu.',
      'The call was stopped before it imported the project; godot_run imports it.',
      'Their guides are now the skills test-hud, test-menu. Whoever writes the code that uses them reads two things first, in one message: those skills and what their scripts declare (action api, ids). Do not search an add-on\'s source for names.',
    ].join('\n')])
    expect(state.imports).toEqual([state.project])
  })

  it('keeps a result of several declaration lists within batchChars, naming the lists that did not fit for the next call', async () => {
    const blender = 'Test Rig (test-rig) is a Blender add-on, which has no GDScript to list; its guide says how to use it.'
    const rest = 'The list of test-trees did not fit in this result; read it with action api and that id.'
    const exact = codePoints(blender) + 2 + codePoints(rest)
    const state = await setup(SESSION_WORDING, { batchChars: exact })
    const fitted = text(await call(state, { action: 'api', ids: ['test-rig', 'test-trees'] }))
    expect(fitted).toBe(`${blender}\n\n${rest}`)
    expect(codePoints(fitted)).toBe(exact)
    await ctx?.fiber.dispose()
    await dir?.cleanup()
    const tighter = await setup(SESSION_WORDING, { batchChars: exact - 1 })
    expect(text(await call(tighter, { action: 'api', ids: ['test-rig', 'test-trees'] }))).toBe('The lists of test-rig, test-trees do not fit in one result together; read each with action api and its id.')
  })

  it('keeps each api text within resultChars, cutting a fixed sentence at a limit below its length', async () => {
    const state = await setup()
    /** The api result of a call within a result limit, in the setup's project or outside one. */
    const api = async (limit: number, args: Record<string, unknown>, project?: string): Promise<string> => {
      const definition = gameAddonToolDefinition({
        manager: state.manager,
        guides: new Map(),
        resultChars: limit,
        batchChars: limit,
        project: () => project === undefined ? Promise.reject(new Error('No project.')) : Promise.resolve(project),
      }, SESSION_WORDING)
      const value = await definition.execute({ action: 'api', ...args }, { signal: new AbortController().signal } as ToolRunContext) as JsonValue
      return definition.output.render({}, value).map(block => block.type === 'text' ? block.text : '').join('')
    }
    expect(await api(40, { id: 'test-rig' })).toBe('Test Rig (test-rig) is a Blender add-on,')
    expect(await api(40, { id: 'test-camera' })).toBe('Test Camera (test-camera) has its script')
    expect(await api(40, { id: 'test-camera' }, state.project)).toBe('Test Camera (test-camera) is not install')
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    for (const limit of [1, 40, 66, 67, 100, 200]) {
      expect(codePoints(await api(limit, { id: 'test-camera' }, state.project)), String(limit)).toBeLessThanOrEqual(limit)
    }
  })

  it('lists where to read about each add-on the project has: a Blender add-on\'s guide, and a Godot add-on\'s guide and declarations also when its copy has no record', async () => {
    const state = await setup()
    expect((await call(state, { action: 'install', id: 'test-rig' })).isError).toBe(false)
    await mkdir(join(state.project, 'addons', 'other_camera'), { recursive: true })
    await writeFile(join(state.project, 'addons', 'other_camera', 'plugin.cfg'), '[plugin]\n\nname="Other"\nversion="0.1"\nscript="plugin.gd"\n')
    expect(text(await call(state, { action: 'list' }))).toBe([
      `${state.project} has 2 catalog add-ons:`,
      '- other-camera: Other Camera 0.1 (Godot, MIT, 1 KB) [in addons/ without a WASD Engine record (version 0.1)]',
      '  Another camera add-on.',
      '  Use when: Never in tests.',
      '  Instead of: test-camera',
      '  Required credit: Other Camera by Other',
      '  Read before coding: its guide (the skill other-camera) and its declarations (action api, id other-camera).',
      '- test-rig: Test Rig 5.2.3 (Blender, GPL-2.0-or-later, ships inside Blender) [installed]',
      '  Control rigs that ship inside Blender.',
      '  Use when: A character needs a rig.',
      '  Read before coding: its guide (the skill test-rig).',
    ].join('\n'))
  })

  it.skipIf(process.platform === 'win32')('ends a Godot add-on\'s guide with the call that lists its declarations when the project\'s addons folder leads outside it, which api refuses to read', async () => {
    const state = await setup()
    const elsewhere = join(dir!.root, 'elsewhere')
    await mkdir(join(elsewhere, 'test_camera'), { recursive: true })
    await symlink(elsewhere, join(state.project, 'addons'))
    const guide = await call(state, { action: 'guide', id: 'test-camera' })
    // The copy has no plugin.cfg that names its version.
    const [note, ...shown] = text(guide).split('\n\n')
    expect(note).toMatch(/^This project has a copy of Test Camera of unknown version without a WASD Engine record; /u)
    expect(shown.join('\n\n')).toBe('# test-camera\n\nUse it like this.\n\nIts classes, signals, functions, and properties with their types: game_addons action api, id test-camera.')
    const api = await call(state, { action: 'api', id: 'test-camera' })
    expect(text(api)).toContain(`addons/test_camera in ${state.project} leads outside the project`)
    expect(failure(api)).toEqual({ name: 'GameAddonPathError', code: 'GAME_ADDON_OUTSIDE_PROJECT' })
  })

  it('shows the guides of several add-ons in one call, with the reason of one that cannot be shown in its place', async () => {
    const state = await setup()
    const guides = await call(state, { action: 'guide', ids: ['test-trees', 'nope', 'test-camera'] })
    expect(guides.isError).toBe(false)
    expect(text(guides)).toBe([
      TREES_HEAD,
      'nope: No catalog add-on has the id "nope"; search the catalog for its id.',
      'Test Camera is not in this project; install it before following this guide.',
      '# test-camera',
      'Use it like this.',
      // A Godot add-on's guide ends with the call that lists what its scripts declare.
      'Its classes, signals, functions, and properties with their types: game_addons action api, id test-camera.',
    ].join('\n\n'))
    const none = await call(state, { action: 'guide', ids: ['nope', 'none'] })
    expect(failure(none)).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_BATCH_FAILED' })
    expect(text(none)).toContain('None of the 2 guides could be shown:\n- nope: No catalog add-on has the id "nope"; search the catalog for its id.\n- none: ')
  })

  it('keeps a result of several guides within batchChars, naming the guides that did not fit for the next call', async () => {
    const rest = 'The guides of test-camera, other-camera did not fit in this result; read them with action guide and those ids.'
    // Room for the first guide and the sentence that names the others, exactly.
    const exact = codePoints(TREES_HEAD) + 2 + codePoints(rest)
    const state = await setup(SESSION_WORDING, { batchChars: exact })
    const ids = ['test-trees', 'test-camera', 'other-camera']
    const fitted = text(await call(state, { action: 'guide', ids }))
    expect(fitted).toBe(`${TREES_HEAD}\n\n${rest}`)
    expect(codePoints(fitted)).toBe(exact)
    // With one code point less, the first guide does not fit beside that sentence, so each is to be read by itself.
    await ctx?.fiber.dispose()
    await dir?.cleanup()
    const tighter = await setup(SESSION_WORDING, { batchChars: exact - 1 })
    expect(text(await call(tighter, { action: 'guide', ids }))).toBe('The guides of test-trees, test-camera, other-camera do not fit in one result together; read each with action guide and its id.')
  })

  it('lists what an add-on\'s scripts declare from the project\'s copy, for several add-ons in one call, and says how to get a list it cannot give', async () => {
    const state = await setup(MCP_WORDING)
    const heading = 'What test-camera declares (names that start with _ are left out):'
    // Without a project, an add-on that comes as a download has no scripts to read.
    const outside = gameAddonToolDefinition({
      manager: state.manager, guides: new Map(), resultChars: RESULT_CHARS, batchChars: BATCH_CHARS, project: () => Promise.reject(new Error('No project.')),
    }, MCP_WORDING)
    const value = await outside.execute({ action: 'api', id: 'test-camera' }, { signal: new AbortController().signal } as ToolRunContext) as JsonValue
    expect(outside.output.render({}, value).map(block => block.type === 'text' ? block.text : '').join(''))
      .toBe('Test Camera (test-camera) has its scripts only in a project that has it installed: install it with action install, then call action api with that project.')
    expect(text(await call(state, { action: 'api', id: 'test-camera', project: 'game' }))).toBe(`Test Camera (test-camera) is not installed in ${state.project}, and its scripts come with its download: install it with action install first.`)
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    const list = [heading, 'manager.gd: autoload TestCameraManager, extends Node', 'nodes/rig.gd: class_name TestRig, extends Node3D'].join('\n')
    expect(text(await call(state, { action: 'api', id: 'test-camera', project: 'game' }))).toBe(list)
    expect(text(await call(state, { action: 'api', id: 'test-camera', project: 'game', reference: 'res://addons/test_camera/nodes/rig.gd' })))
      .toBe('What nodes/rig.gd of test-camera declares (names that start with _ are left out):\nnodes/rig.gd: class_name TestRig, extends Node3D')
    const unknown = await call(state, { action: 'api', id: 'test-camera', project: 'game', reference: 'camera.gd' })
    expect(failure(unknown)).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    expect(text(unknown)).toContain('test-camera has no script "camera.gd"; its scripts are manager.gd, nodes/rig.gd, plugin.gd.')
    expect(text(await call(state, { action: 'api', ids: ['test-camera', 'test-rig'], project: 'game' }))).toBe([
      list,
      'Test Rig (test-rig) is a Blender add-on, which has no GDScript to list; its guide says how to use it.',
    ].join('\n\n'))
  })

  it('refuses id with ids, more ids than one call takes, a reference with several ids, and ids for the actions that take one id', async () => {
    const state = await setup()
    const refusals: Array<readonly [Record<string, unknown>, string]> = [
      [{ action: 'install', id: 'test-camera', ids: ['test-rig'] }, 'action install takes id or ids, not both.'],
      [{ action: 'guide', ids: [] }, 'ids needs 1 to 12 catalog add-on ids from action search.'],
      [{ action: 'api', ids: Array.from({ length: 13 }, (_, index) => `camera-${String(index)}`) }, 'ids takes at most 12 add-ons; name the others in another call.'],
      [{ action: 'guide', ids: ['test-camera', 'test-trees'], reference: 'references/kinds.md' }, 'reference goes with one id: the guide that links the file.'],
      [{ action: 'api', ids: ['test-camera', 'other-camera'], reference: 'manager.gd' }, 'reference goes with one id: the add-on whose script it names.'],
    ]
    for (const [args, reason] of refusals) {
      const refused = await call(state, args)
      expect(failure(refused), JSON.stringify(args)).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
      expect(text(refused), JSON.stringify(args)).toContain(reason)
    }
    for (const action of ['search', 'remove', 'list']) {
      const refused = await call(state, { action, ids: ['test-camera'] })
      expect(failure(refused), action).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    }
    expect(state.imports).toEqual([])
  })

  it('hides an add-on that the user turned off from searches, refuses its guide and installation, and marks it in the list', async () => {
    const state = await setup()
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    state.off.add('test-camera')
    const refusal = 'The user turned Test Camera (test-camera) off in WASD Engine\'s Add-ons dialog, so agents cannot use it. Do the work without it, or ask the user to turn it on there.'
    const search = text(await call(state, { action: 'search', query: 'camera smoothing' }))
    expect(search).toContain('1 matching add-on:\n- other-camera: Other Camera 0.1 (Godot, MIT, 1 KB)\n')
    expect(search).not.toContain('- test-camera:')
    const guide = await call(state, { action: 'guide', id: 'test-camera' })
    expect(guide.isError).toBe(true)
    expect(text(guide)).toContain(refusal)
    expect(text(await call(state, { action: 'install', id: 'test-camera' }))).toContain(refusal)
    const api = await call(state, { action: 'api', id: 'test-camera' })
    expect(failure(api)).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_PERMISSION_DENIED' })
    expect(text(api)).toContain(refusal)
    expect(text(await call(state, { action: 'api', ids: ['test-camera', 'test-rig'] })))
      .toBe(`test-camera: ${refusal}\n\nTest Rig (test-rig) is a Blender add-on, which has no GDScript to list; its guide says how to use it.`)
    // The add-on that the user turned off has no line on reading it.
    const listed = text(await call(state, { action: 'list' }))
    expect(listed).toContain(`${state.project} has 1 catalog add-on; agents cannot use the ones the user turned off:\n- test-camera: Test Camera 1.2.0 (Godot, MIT, 1 KB) [installed, turned off by the user]\n`)
    expect(listed).not.toContain('Read before coding')
    expect(text(await call(state, { action: 'remove', id: 'test-camera' }))).toContain('Removed test-camera')
    for (const id of ['other-camera', 'test-rig', 'test-trees']) state.off.add(id)
    expect(text(await call(state, { action: 'search' }))).toBe('The user turned off every catalog add-on in WASD Engine\'s Add-ons dialog, so agents cannot use any. Do the work without add-ons, or ask the user to turn the ones it needs on there.')
    expect(state.asked).toEqual([])
  })

  it('reports an unknown id and a missing project as tool errors', async () => {
    const state = await setup()
    const unknown = await call(state, { action: 'install', id: 'nope' })
    expect(text(unknown)).toContain('No catalog add-on has the id "nope"')
    expect(failure(unknown)).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_NOT_FOUND' })
    expect(text(await call(state, { action: 'list', project: 'elsewhere' }))).toContain('No project.godot in elsewhere.')
    // The project that api names decides whose copy of the scripts it reads, so it must resolve.
    for (const args of [{ id: 'test-camera' }, { ids: ['test-camera', 'test-rig'] }]) {
      const elsewhere = await call(state, { action: 'api', ...args, project: 'elsewhere' })
      expect(elsewhere.isError, JSON.stringify(args)).toBe(true)
      expect(text(elsewhere), JSON.stringify(args)).toContain('No project.godot in elsewhere.')
    }
  })

  it('records the class and code of each refusal, so that a result says why without its text', async () => {
    const state = await setup()
    expect((await call(state, { action: 'install', id: 'test-camera' })).isError).toBe(false)
    expect(failure(await call(state, { action: 'install', id: 'other-camera' }))).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_CONFLICT' })
    expect(failure(await call(state, { action: 'remove', id: 'test-rig' }))).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_NOT_INSTALLED' })
    expect(failure(await call(state, { action: 'install' }))).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    state.off.add('test-trees')
    expect(failure(await call(state, { action: 'guide', id: 'test-trees' }))).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_PERMISSION_DENIED' })
    expect(failure(await call(state, { action: 'install', id: 'test-trees' }))).toEqual({ name: 'GameAddonError', code: 'GAME_ADDON_PERMISSION_DENIED' })
  })
})

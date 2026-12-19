/**
 * REAL-composition proof: a test-only `cordis.yml` boots the model, Session, persistence, tool, prompt, executor, Agent,
 * agent loop, filesystem, working directory, and Typert registry rows and the `project-history` row, under the shipped
 * row's id and package, through the vendored Loader. A scripted Session model changes a file of the game project with a
 * tool: the version that starts the turn holds the file before the tool ran, the version that ends it holds the change
 * and the first line of the prompt, and undoing the turn through the `projectHistory` service puts the file back and
 * tells the Session's model, in its next request, which file changed. Every top-level Session in the project gets that
 * note once, and no other Session does. The undo answers once the agents have it, but waits neither longer than
 * `noteWaitMs` nor while the app closes for one whose folder takes long to look up, and a Session that closes meanwhile
 * gets the note when it resumes. A version holds the game's add-on records and credits in `.wasdengine/` and leaves out
 * the rest of that folder, and the files that hold secrets but the `.env.example` that lists their names. Its entry in
 * the `game-mcp/activity` waterfall, which the Desktop app's update restart reads, keeps the other game tools' entries.
 * A connected agent's game tool call in the game, which runs no turn, keeps the game in use, so the versions saved
 * between turns hold the agent's changes.
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import * as AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import * as LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { findSystemGit } from '@deepseek-ai/dsh-git-runtime'
import * as Llm from '@deepseek-ai/dsh-llm'
import { createUserMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import * as SessionStore from '@deepseek-ai/dsh-session-store'
import * as PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import * as SessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionProjection from '@deepseek-ai/dsh-session-projection'
import * as SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as Tools from '@deepseek-ai/dsh-tools'
import * as TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as ProjectHistory from '../src/index.ts'
import { stuckGit } from './stuck-git.ts'

/** The fork's overlay that inserts the shipped `project-history` row. */
const GAME_TOOLS_OVERLAY = fileURLToPath(new URL('../../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml', import.meta.url))

/** What a spec does before each lookup of a path's real one, such as waiting; nothing by default. */
const before = vi.hoisted(() => ({ realpath: (_path: string): Promise<void> => Promise.resolve() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    realpath: async (...args: Parameters<typeof actual.realpath>) => {
      await before.realpath(String(args[0]))
      return await actual.realpath(...args)
    },
  }
})

const git = await findSystemGit()
const HOUR_MS = 60 * 60 * 1000

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  before.realpath = () => Promise.resolve()
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** The shipped row's id and package, as the game tools overlay inserts them. */
function shippedRow(): { readonly id: string; readonly name: string } {
  const row = loadOverlayPatches('project-history', GAME_TOOLS_OVERLAY)
    .flatMap(patch => patch.insert ?? [])
    .find(entry => entry.id === 'project-history')
  expect(row).toMatchObject({ id: 'project-history', name: '@deepseek-ai/dsh-project-history' })
  return { id: 'project-history', name: '@deepseek-ai/dsh-project-history' }
}

/**
 * Boot the test composition through the Loader.
 * @param work - the game project, the Agents' working directory.
 * @param data - the plugin's data folder.
 * @param config - configuration of the `project-history` row that replaces the test's own.
 * @returns the booted context.
 */
async function boot(work: string, data: string, config: Record<string, number | string> = {}): Promise<Context> {
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', Llm],
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionData],
    ['@deepseek-ai/dsh-session-persistence-jsonl', SessionPersistence],
    ['@deepseek-ai/dsh-session-projection', SessionProjection],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', Tools],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop],
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-working-directory', WorkingDirectory],
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-project-history', ProjectHistory],
  ])
  const configPath = join(root!, 'cordis.yml')
  // JSON is YAML, so each configuration keeps its exact values.
  const row = (name: string, config?: unknown): string[] => [`- name: '${name}'`, ...config === undefined ? [] : [`  config: ${JSON.stringify(config)}`]]
  const shipped = shippedRow()
  await writeFile(configPath, [
    ...row('@deepseek-ai/dsh-llm'),
    ...row('@deepseek-ai/dsh-session-store'),
    ...row('@deepseek-ai/dsh-session-data-persisted'),
    ...row('@deepseek-ai/dsh-session-persistence-jsonl', { root: join(root!, 'sessions') }),
    ...row('@deepseek-ai/dsh-session-projection'),
    ...row('@deepseek-ai/dsh-system-prompt'),
    ...row('@deepseek-ai/dsh-tools'),
    ...row('@deepseek-ai/dsh-tool-registry-native'),
    ...row('@deepseek-ai/dsh-agent'),
    ...row('@deepseek-ai/dsh-agent-loop', { agents: [] }),
    ...row('@deepseek-ai/dsh-fs-local', { cwd: work }),
    ...row('@deepseek-ai/dsh-working-directory', { defaultDirectory: work }),
    ...row('@deepseek-ai/dsh-typert-registry'),
    `- id: ${shipped.id}`,
    ...row(shipped.name, {
      dataRoot: data,
      gitPath: git?.path,
      snapshotIntervalMs: HOUR_MS,
      syncStartDelayMs: HOUR_MS,
      syncIntervalMs: HOUR_MS,
      noteWaitMs: HOUR_MS,
      // The versions these tests save need no more free space than the machine that runs them has.
      minFreeBytes: 0,
      ...config,
    }).map(line => line.startsWith('- ') ? `  ${line.slice(2)}` : line),
    '',
  ].join('\n'))
  const ctx = new Context()
  context = ctx
  ctx.baseUrl = `${pathToFileURL(root!).href}/`
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  // Entry trees call only the module loader's `import`; this one answers from the test's own imports.
  Reflect.set(ctx.loader, 'internal', {
    version: 'v2',
    import: (specifier: string): Promise<unknown> => modules.has(specifier)
      ? Promise.resolve(modules.get(specifier))
      : Promise.reject(new Error(`unexpected Loader import: ${specifier}`)),
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const unloaded = [...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)
  expect(unloaded.map(entry => entry.options.name)).toEqual([])
  return ctx
}

/** The text of a request's messages, joined. */
function requestText(request: GenerateOptions | undefined): string {
  return (request?.messages ?? []).flatMap((message) => {
    const content = message.content
    return typeof content === 'string' ? [content] : content.flatMap(block => block.type === 'text' ? [block.text] : [])
  }).join('\n')
}

/** Prompt an agent and wait until its turn ends. */
async function prompt(agent: Agent, text: string): Promise<void> {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await Promise.resolve()
  await agent.whenIdle()
}

/** The notes about changed files that wait for an agent's next request, in order. */
function waitingNotes(agent: Agent): string[] {
  return agent.inbox.nextStep.filter(message => message.source.kind === 'project-history')
    .map(message => message.content.map(block => block.type === 'text' ? block.text : '').join(''))
}

/** A booted game in which a turn of its agent made the frog jump. */
interface JumpedGame {
  readonly ctx: Context
  /** The game's folder. */
  readonly work: string
  /** The folder the agent works in, a link to the game's, so that a spec can tell its lookup from the others. */
  readonly link: string
  readonly model: MockAdapter
  readonly handle: AgentHandle
  /** The id of the version that ended the turn. */
  readonly jump: string
}

const MOCK = { provider: 'mock', model: 'mock' }

/** The note about the undo of the turn in which the frog learned to jump. */
const UNDID = expect.stringContaining('The user undid the changes of the turn ("Make the frog jump.") in this project. ') as string

/**
 * Boot a game and let its agent change it in a turn.
 * @param config - configuration of the `project-history` row that replaces the test's own.
 * @returns the game; its model answers one more request.
 */
async function jumpedGame(config: Record<string, number | string> = {}): Promise<JumpedGame> {
  root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
  const work = join(root, 'Space Frogs')
  const link = join(root, 'frogs')
  await mkdir(work)
  await symlink(work, link, 'junction')
  await writeFile(join(work, 'project.godot'), 'config_version=5\n')
  await writeFile(join(work, 'player.gd'), 'extends Node\n')
  const ctx = await boot(work, join(root, 'data'), config)
  ctx.tools.register(defineContentToolFixture({
    name: 'make_jump',
    description: 'Stands for the agent editing the player script.',
    parameters: {},
    async execute() {
      await writeFile(join(work, 'player.gd'), 'extends Node\n\nfunc jump():\n\tpass\n')
      return [{ type: 'text', text: 'edited player.gd' }]
    },
  }))
  const model = new MockAdapter([toolCallResponse('jump-1', 'make_jump', {}), textResponse('The frog jumps now.'), textResponse('Noted.')])
  ctx.llm.registerAdapter(['mock'], model)
  const handle = await ctx.agents.create({ sessionId: SessionId('frogs'), meta: { cwd: link }, agentOptions: MOCK })
  await prompt(handle.agent, 'Make the frog jump.')
  const jump = await vi.waitFor(async () => {
    const [newest] = (await ctx.projectHistory.versions(work, null, new AbortController().signal)).versions
    expect(newest?.kind).toBe('turn')
    return newest!.id
  }, { timeout: 10_000 })
  return { ctx, work, link, model, handle, jump }
}

/** Hold back the lookups of a folder's real path until `end`; `waiting` settles once so many wait. */
function holdLookups(folder: string): { readonly waiting: (count: number) => Promise<void>; readonly end: () => void } {
  let count = 0
  const ended = Promise.withResolvers<undefined>()
  before.realpath = (path) => {
    if (path !== folder) return Promise.resolve()
    count += 1
    return ended.promise
  }
  return {
    waiting: expected => vi.waitFor(() => { expect(count).toBe(expected) }, { timeout: 10_000 }),
    end: () => { ended.resolve(undefined) },
  }
}

// Each test runs Git many times, which takes longer than the default limit on a busy computer.
describe.skipIf(git === undefined)('project history in a Loader-booted composition', { timeout: 30_000 }, () => {
  it('saves the files before and after a turn, and tells the model which files an undo of the turn changed', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    await writeFile(join(work, 'player.gd'), 'extends Node\n')
    // The game's add-on records, credits, and record of its music's models are its files; the rest of WASD Engine's
    // folder is not.
    await mkdir(join(work, '.wasdengine'), { recursive: true })
    for (const name of ['addons.json', 'addon-settings.json', 'credits.json', 'music.json', 'export-cache.json']) {
      await writeFile(join(work, '.wasdengine', name), '{}\n')
    }
    for (const name of ['.env', '.env.example', 'release.keystore']) await writeFile(join(work, name), 'STORE_PASSWORD=\n')
    const ctx = await boot(work, join(root, 'data'))
    let seenByTool = ''
    ctx.tools.register(defineContentToolFixture({
      name: 'make_jump',
      description: 'Stands for the agent editing the player script.',
      parameters: {},
      async execute() {
        // The version that starts the turn exists before the tool changes a file.
        const saved = await ctx.projectHistory.versions(work, null, new AbortController().signal)
        seenByTool = saved.versions.map(version => version.kind).join(',')
        await writeFile(join(work, 'player.gd'), 'extends Node\n\nfunc jump():\n\tpass\n')
        return [{ type: 'text', text: 'edited player.gd' }]
      },
    }))
    const model = new MockAdapter([
      toolCallResponse('jump-1', 'make_jump', {}),
      textResponse('The frog jumps now.'),
      textResponse('Noted.'),
    ])
    ctx.llm.registerAdapter(['mock'], model)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('frogs'), meta: { cwd: work }, agentOptions: { provider: 'mock', model: 'mock' } })
    await prompt(agent, 'Make the frog jump.\nUse the space bar.')
    expect(seenByTool).toBe('turn-start')

    const signal = new AbortController().signal
    const page = await vi.waitFor(async () => {
      const listed = await ctx.projectHistory.versions(work, null, signal)
      expect(listed.versions.map(version => version.kind)).toEqual(['turn', 'turn-start'])
      return listed
    }, { timeout: 10_000 })
    const [end, start] = page.versions
    expect(end).toMatchObject({ label: 'Make the frog jump.', turnStart: start?.id, here: true, filesChanged: 1, backedUp: false })
    expect((await ctx.projectHistory.changes(work, start!.id, signal)).map(change => change.path)).toEqual([
      '.env.example', '.wasdengine/addon-settings.json', '.wasdengine/addons.json', '.wasdengine/credits.json', '.wasdengine/music.json',
      '.wasdengine/project.json', 'player.gd', 'project.godot',
    ])
    expect(await ctx.projectHistory.changes(work, end!.id, signal)).toEqual([{ path: 'player.gd', change: 'modified' }])
    expect(await ctx.projectHistory.status(work, signal)).toMatchObject({ directory: await realpath(work), name: 'Space Frogs', history: 'on' })

    const undone = await ctx.projectHistory.undoTurn(work, end!.id, signal)
    expect(undone.changed).toEqual([{ path: 'player.gd', change: 'modified' }])
    expect(await readFile(join(work, 'player.gd'), 'utf8')).toBe('extends Node\n')
    await prompt(agent, 'Thanks.')
    expect(model.requests).toHaveLength(3)
    expect(requestText(model.requests[2])).toContain('The user undid the changes of the turn ("Make the frog jump.") in this project. '
      + 'These files changed outside this conversation, so read a file again before you change it:\n- player.gd (changed)')
    const notes = agent.session.snapshotEvents()
      .filter(event => event.type === 'user/message' && event.data.source.kind === 'project-history')
    expect(notes).toHaveLength(1)
  })

  it('answers an undo and a restore once the agent has the note, so the next request carries it', async () => {
    const { ctx, work, link, model, handle: { agent }, jump } = await jumpedGame()
    // The folder takes a moment to look up, as on a busy computer.
    before.realpath = path => path === link ? new Promise((settle) => { setTimeout(settle, 100) }) : Promise.resolve()
    const signal = new AbortController().signal
    await ctx.projectHistory.undoTurn(work, jump, signal)
    expect(waitingNotes(agent)).toEqual([UNDID])
    await ctx.projectHistory.restore(work, jump, null, signal)
    expect(waitingNotes(agent)).toEqual([UNDID, expect.stringContaining('The user restored this project to the version saved at ')])

    await prompt(agent, 'Thanks.')
    expect(model.requests).toHaveLength(3)
    expect(requestText(model.requests[2])).toMatch(/The user undid the changes[^]*The user restored this project[^]*Thanks\./u)
    expect(waitingNotes(agent)).toEqual([])
  })

  it('answers an undo without an agent whose folder takes too long to look up, which gets the note later', async () => {
    const { ctx, work, handle: { agent }, jump } = await jumpedGame({ noteWaitMs: 100 })
    const slow = join(root!, 'slow drive')
    await symlink(work, slow, 'junction')
    const other = await ctx.agents.create({ sessionId: SessionId('slow'), meta: { cwd: slow }, agentOptions: MOCK })
    const lookups = holdLookups(slow)
    await ctx.projectHistory.undoTurn(work, jump, new AbortController().signal)
    expect([waitingNotes(agent), waitingNotes(other.agent)]).toEqual([[UNDID], []])
    lookups.end()
    await vi.waitFor(() => { expect(waitingNotes(other.agent)).toEqual([UNDID]) }, { timeout: 10_000 })
    expect(waitingNotes(agent)).toEqual([UNDID])
  })

  it('tells neither a subagent nor an agent of another folder about an undo', async () => {
    const { ctx, work, handle: { agent }, jump } = await jumpedGame()
    const elsewhere = join(root!, 'Other Game')
    await mkdir(elsewhere)
    const others = [
      await ctx.agents.create({ sessionId: SessionId('subagent'), meta: { cwd: work, origin: 'subagent', delegationDepth: 1 }, agentOptions: MOCK }),
      await ctx.agents.create({ sessionId: SessionId('elsewhere'), meta: { cwd: elsewhere }, agentOptions: MOCK }),
      // A folder that is gone has no real path, so its own counts.
      await ctx.agents.create({ sessionId: SessionId('gone'), meta: { cwd: join(root!, 'gone') }, agentOptions: MOCK }),
    ]
    await ctx.projectHistory.undoTurn(work, jump, new AbortController().signal)
    expect(waitingNotes(agent)).toEqual([UNDID])
    expect(others.map(other => waitingNotes(other.agent))).toEqual([[], [], []])
  })

  it('gives a Session that resumes while an undo ends its note once', async () => {
    const { ctx, work, link, handle, jump } = await jumpedGame()
    await handle.dispose()
    const lookups = holdLookups(link)
    const undoing = Promise.withResolvers<unknown>()
    // The undo ends once the resumed agent is listed, and before it gets the notes of the time its Session was closed.
    ctx.on('agent/created', async () => {
      undoing.resolve(ctx.projectHistory.undoTurn(work, jump, new AbortController().signal))
      await lookups.waiting(1)
    }, { prepend: true })
    const resuming = ctx.agents.resume({ resumeSessionId: SessionId('frogs'), agentOptions: MOCK })
    await lookups.waiting(2)
    lookups.end()
    await undoing.promise
    expect(waitingNotes((await resuming).agent)).toEqual([UNDID])
  })

  it('gives a Session that closed before its note reached it the note when it resumes, and the undo goes on', async () => {
    const { ctx, work, link, handle, jump } = await jumpedGame()
    const lookups = holdLookups(link)
    const undoing = ctx.projectHistory.undoTurn(work, jump, new AbortController().signal)
    await lookups.waiting(1)
    await handle.dispose()
    lookups.end()
    expect((await undoing).changed).toEqual([{ path: 'player.gd', change: 'modified' }])
    expect(ctx.logger.buffer.filter(message => message.type === 'warn').map(message => String(message.args[0])))
      .toEqual([expect.stringContaining(`project-history: the Session frogs was not told which files changed in ${await realpath(work)}: `)])

    const { agent } = await ctx.agents.resume({ resumeSessionId: SessionId('frogs'), agentOptions: MOCK })
    expect(waitingNotes(agent)).toEqual([UNDID])
  })

  it('closes while an undo waits for an agent whose folder takes long to look up', async () => {
    const { ctx, work, link, jump } = await jumpedGame()
    const lookups = holdLookups(link)
    const undoing = ctx.projectHistory.undoTurn(work, jump, new AbortController().signal)
    await lookups.waiting(1)
    await ctx.fiber.dispose()
    context = undefined
    expect((await undoing).changed).toEqual([{ path: 'player.gd', change: 'modified' }])
    // The lookup that ends afterwards finds no agent, which is no failure of the app.
    lookups.end()
    await new Promise((settle) => { setTimeout(settle, 50) })
  })

  it('tells the update restart whether it works, beside the other game tools\' entries', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    const ctx = await boot(work, join(root, 'data'))
    const library = { source: 'library', busy: true }
    ctx.on('game-mcp/activity', async next => [library, ...await next()])
    const entries = await ctx.waterfall('game-mcp/activity', () => Promise.resolve([]))
    expect(entries).toHaveLength(2)
    expect(entries).toEqual(expect.arrayContaining([library, { source: 'project-history', busy: false }]))
  })

  it('tells the first conversation in a game downloaded from the account which prompts changed it, once', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    const data = join(root, 'data')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    await writeFile(join(work, 'player.gd'), 'extends Node\n')
    const ctx = await boot(work, data)
    ctx.tools.register(defineContentToolFixture({
      name: 'make_jump',
      description: 'Stands for the agent editing the player script.',
      parameters: {},
      async execute() {
        await writeFile(join(work, 'player.gd'), 'extends Node\n\nfunc jump():\n\tpass\n')
        return [{ type: 'text', text: 'edited player.gd' }]
      },
    }))
    const model = new MockAdapter([
      toolCallResponse('jump-1', 'make_jump', {}),
      textResponse('The frog jumps now.'),
      textResponse('The frog jumps with the space bar; what next?'),
    ])
    ctx.llm.registerAdapter(['mock'], model)
    const options = { provider: 'mock', model: 'mock' }
    const earlier = await ctx.agents.create({ sessionId: SessionId('earlier'), meta: { cwd: work }, agentOptions: options })
    earlier.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Make the frog jump.' }], source: { kind: 'user' } }))
    await Promise.resolve()
    await earlier.agent.whenIdle()
    const signal = new AbortController().signal
    await vi.waitFor(async () => {
      const listed = await ctx.projectHistory.versions(work, null, signal)
      expect(listed.versions.map(version => version.kind)).toEqual(['turn', 'turn-start'])
    }, { timeout: 10_000 })

    // A download marks the game's store, and the first conversation that starts in the folder takes the mark.
    const { projectId } = await ctx.projectHistory.status(work, signal)
    const mark = join(data, 'stores', projectId!, 'handoff.json')
    await writeFile(mark, `${JSON.stringify({ format: 1, at: Date.now() })}\n`)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('downloaded'), meta: { cwd: work }, agentOptions: options })
    await expect(readFile(mark, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Keep going.' }], source: { kind: 'user' } }))
    await Promise.resolve()
    await agent.whenIdle()
    const notes = (): number => agent.session.snapshotEvents()
      .filter(event => event.type === 'user/message' && event.data.source.kind === 'project-history').length
    expect(notes()).toBe(1)
    const sent = requestText(model.requests.at(-1))
    expect(sent).toContain('This game project was downloaded to this computer from the user\'s account. '
      + 'Earlier work on it happened on other computers, in conversations that are not on this computer.\n'
      + 'The latest requests that changed it, newest first:\n- ')
    expect(sent).toContain(': Make the frog jump.')
    expect(notes()).toBe(1)
  })

  it('saves the version that ends a turn before its disposal settles, and writes nothing once it has', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    const data = join(root, 'data')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    await writeFile(join(work, 'player.gd'), 'extends Node\n')
    const ctx = await boot(work, data)
    ctx.tools.register(defineContentToolFixture({
      name: 'make_jump',
      description: 'Stands for the agent editing the player script.',
      parameters: {},
      async execute() {
        await writeFile(join(work, 'player.gd'), 'extends Node\n\nfunc jump():\n\tpass\n')
        return [{ type: 'text', text: 'edited player.gd' }]
      },
    }))
    ctx.llm.registerAdapter(['mock'], new MockAdapter([toolCallResponse('jump-1', 'make_jump', {}), textResponse('The frog jumps now.')]))
    const options = { provider: 'mock', model: 'mock' }
    const { agent } = await ctx.agents.create({ sessionId: SessionId('closing'), meta: { cwd: work }, agentOptions: options })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Make the frog jump.' }], source: { kind: 'user' } }))
    await Promise.resolve()
    await agent.whenIdle()

    // The app quits as the turn ends, while the version that ends it is being saved.
    await ctx.fiber.dispose()
    context = undefined
    const [projectId] = await readdir(join(data, 'stores'))
    const store = join(data, 'stores', projectId!)
    const { stdout } = await promisify(execFile)(git!.path, ['--git-dir', store, 'for-each-ref', '--format=%(refname)', 'refs/wasd/versions/'])
    expect(stdout.trim().split('\n')).toHaveLength(2)
    await rm(data, { recursive: true })
  })

  it.skipIf(process.platform === 'win32')('closes once its wait is over while Git still saves a version, as of a game with many new files', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    const data = join(root, 'data')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    const { path, stuck } = await stuckGit(join(root, 'bin'), git!.path, 'add')
    const ctx = await boot(work, data, { gitPath: path, closeWaitMs: 200 })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('What should the frog do?')]))
    const { agent } = await ctx.agents.create({ sessionId: SessionId('closing'), meta: { cwd: work }, agentOptions: { provider: 'mock', model: 'mock' } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Hello.' }], source: { kind: 'user' } }))
    await Promise.resolve()
    await agent.whenIdle()
    await stuck()

    // Git would go on for longer than this test may take.
    await ctx.fiber.dispose()
    context = undefined
    const [projectId] = await readdir(join(data, 'stores'))
    expect(await readdir(join(data, 'stores', projectId!))).not.toContain('index.lock')
    await rm(data, { recursive: true })
  })

  it('saves the changes of an agent connected through the game tools, which runs no turns, while it works in the game', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'Space Frogs')
    const data = join(root, 'data')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'project.godot'), 'config_version=5\n')
    await writeFile(join(work, 'player.gd'), 'extends Node\n')
    const ctx = await boot(work, data, { snapshotIntervalMs: 1000 })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([]))
    const { agent } = await ctx.agents.create({ sessionId: SessionId('connected'), meta: { cwd: work }, agentOptions: { provider: 'mock', model: 'mock' } })
    // The connected agent edits the game with its own tools, then runs it with a game tool.
    await writeFile(join(work, 'player.gd'), 'extends Node\n\nfunc jump():\n\tpass\n')
    ctx.emit('game-mcp/tool-result', { provider: 'godot', tool: 'godot_run', args: {}, client: { id: 'claude-code', title: 'Claude Code' }, agent, isError: false, cancelled: false })
    await vi.waitFor(async () => {
      const [projectId] = await readdir(join(data, 'stores'))
      const store = join(data, 'stores', projectId!)
      const { stdout } = await promisify(execFile)(git!.path, ['--git-dir', store, 'show', 'refs/wasd/latest:player.gd'])
      expect(stdout).toBe('extends Node\n\nfunc jump():\n\tpass\n')
    }, { timeout: 15_000, interval: 200 })
  })

  it('reports a folder that is not a game project and keeps no versions of it', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-project-history-loader-'))
    const work = join(root, 'notes')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'todo.txt'), 'buy milk\n')
    const ctx = await boot(work, join(root, 'data'))
    const signal = new AbortController().signal
    expect(await ctx.projectHistory.status(work, signal)).toMatchObject({ projectId: null, history: 'not-a-project' })
    await expect(ctx.projectHistory.versions(work, null, signal)).rejects.toMatchObject({ code: 'projectHistory/not-a-project' })
  })
})

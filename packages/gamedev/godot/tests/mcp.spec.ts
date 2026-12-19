/**
 * Agents connected through WASD Engine's MCP server run the Session's own Godot tools for a Session of their own:
 * the whole chain from the official MCP client over HTTP, through the game MCP server and the Godot provider, to a
 * fake Godot game, with screenshots as PNG bytes and the window asked to show the Session that runs the game.
 */
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import GameMcpServer, { type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/index.ts'
import { agentScreenshotWidth, godotMcpProvider, MCP_INSTRUCTIONS, MCP_WORDING } from '../src/mcp.ts'
import { SESSION_WORDING } from '../src/tools.ts'
import { fakeAgent } from './agents.ts'
import { compose, type Composition } from './composition.ts'

const TIMEOUT = 60_000

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/** The composition with the game MCP server, a Workspace registry, and a Session controller that creates fake Agents. */
async function connected(game: Record<string, unknown> = {}, config: Partial<Config> = {}) {
  const current = composition = await compose({ game: { game }, config })
  const { ctx, dir } = current
  const workspaces: Array<{ id: string; path: string; sessionIds: SessionId[] }> = []
  ctx.provide('workspaceRegistry', {
    list: () => workspaces,
    create: async (path: string) => {
      const workspace = { id: `w${workspaces.length + 1}`, path, sessionIds: [] }
      workspaces.push(workspace)
      return workspace
    },
    archivedSessionIds: [],
  } as never)
  const created: SessionId[] = []
  Object.assign(current.sessionController, {
    create: async ({ workspaceId }: { workspaceId: string }) => {
      const sessionId = brandString<SessionId>(`agent-session-${created.length + 1}`)
      created.push(sessionId)
      workspaces.find(workspace => workspace.id === workspaceId)?.sessionIds.push(sessionId)
      await fakeAgent(ctx, sessionId)
      return { sessionId }
    },
  })
  // The system's temporary folder holds the test's game projects, which the server registers.
  await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(dir.root, 'game-mcp'), port: 0, temporaryFolders: [] }))
  const server = ctx.get('gameMcp') as GameMcpServer
  const views: GameMcpView[] = []
  const stop = new AbortController()
  void (async () => {
    for await (const view of server.watch(stop.signal)) views.push(view)
  })()
  ctx.effect(() => () => { stop.abort() })
  await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
  const token = (await readFile(join(dir.root, 'game-mcp', 'token'), 'utf8')).trim()
  const client = new Client({ name: 'claude-code', version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(views.at(-1)?.url as string), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  return { ...current, client, views, workspaces, created }
}

type CallResult = Awaited<ReturnType<Client['callTool']>>

function text(result: CallResult): string {
  return (result.content as Array<{ type: string; text?: string }>).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

function images(result: CallResult): Array<{ data: string; mimeType: string }> {
  return (result.content as Array<{ type: string; data?: string; mimeType?: string }>)
    .flatMap(block => block.type === 'image' ? [{ data: block.data as string, mimeType: block.mimeType as string }] : [])
}

describe('the Godot tools over WASD Engine\'s MCP server', () => {
  it('names the Godot release of the managed runtime in the instructions, and with Jolt for a new project in the guide', async () => {
    const { client } = await connected({}, { runnerPath: '', libgodotPath: '' })
    expect(client.getInstructions()).toContain(
      '\n- godot: Run, see, play, and measure the Godot 4.8 game in WASD Engine\'s window, where the user plays it too.\n')
    // The server instructions hold no guide: an agent reads it in a search of the plugin.
    expect(client.getInstructions()).not.toContain(MCP_INSTRUCTIONS)
    expect(text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'godot' } }))).toContain(
      `Godot guide (where it names one of the tools below without the godot_ prefix, add the prefix):\n\n${MCP_INSTRUCTIONS}\n`
      + 'The godot_* tools run Godot 4.8: write code for it, and in a new project.godot, start config/features with "4.8" '
      + 'and set 3d/physics_engine="Jolt Physics" under [physics].\n\n')
  }, TIMEOUT)

  it('names no Godot release in the instructions or the guide for configured runtime paths', async () => {
    const { client } = await connected()
    expect(client.getInstructions()).toContain(
      '\n- godot: Run, see, play, and measure the Godot game in WASD Engine\'s window, where the user plays it too.\n')
    const plugin = text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'godot' } }))
    expect(plugin).toContain(`Godot guide (where it names one of the tools below without the godot_ prefix, add the prefix):\n\n${MCP_INSTRUCTIONS}\n\n`)
    expect(plugin).not.toContain('The godot_* tools run Godot')
  }, TIMEOUT)

  it('tells agents how a new game starts with Godot, in the instructions, the new project\'s result, and the setup prompt', async () => {
    const { ctx, dir, client, views } = await connected({}, { runnerPath: '', libgodotPath: '' })
    const path = join(dir.root, 'Frogs')
    ctx.provide('gameProjectController', { create: async () => ({ workspace: { title: 'Frogs', path }, git: true }) } as never)
    expect(client.getInstructions()).toContain('create the project with create_game_project unless you have its folder, '
      + 'write project.godot, install the add-ons that fit (game_addons action search), and write a plan file')
    expect(views.at(-1)?.prompt).toContain(': Godot to run, test, and play my game, Blender')
    expect(views.at(-1)?.prompt).toContain('Games you start with godot_run play inside the WASD Engine window, where I can watch and play them, '
      + 'so test them with godot_play')
    const { engine } = godotMcpProvider({} as never, () => Promise.resolve({ kind: 'libgodot', state: 'ready' }), '4.8')
    const created = text(await client.callTool({ name: 'create_game_project', arguments: { name: 'Frogs', location: dir.root } }))
    expect(created).toContain(` Make the game in this folder, and ${String(engine?.newProject)} Where a game tool takes project, `)
    expect(created.endsWith(` ${String(engine?.modelHint)}`)).toBe(true)
  }, TIMEOUT)

  it.each([
    { named: 'the Godot release', release: '4.8', features: 'config/features starting with "4.8", ' },
    { named: 'no release that it does not know', release: undefined, features: '' },
  ])('asks for a project.godot that names $named, before any add-on', ({ release, features }) => {
    // Add-ons install only into a folder that has a project.godot, and the Compatibility renderer of the Web builds can draw
    // whole views black past its default of 32 omni and 32 spot lights in a frame.
    expect(godotMcpProvider({} as never, () => Promise.resolve({ kind: 'libgodot', state: 'ready' }), release).engine).toEqual({
      setup: 'write project.godot, install the add-ons that fit (game_addons action search)',
      newProject: `write its project.godot before you install add-ons into it: ${features}`
        + 'renderer/rendering_method="forward_plus" for desktop 3D ("gl_compatibility" for a Web-first game) '
        + 'and limits/opengl/max_renderable_lights=128 under [rendering], '
        + '3d/physics_engine="Jolt Physics" under [physics], '
        + 'window/size/viewport_width=1280, window/size/viewport_height=720, window/stretch/mode="canvas_items" ("viewport" for pixel art), '
        + 'and window/stretch/aspect="expand" under [display], and the input actions the plan names, so that helpers need not edit it.',
      modelHint: 'The game\'s page credits the AI model that makes the game: pass model, the full name of the AI model you are, such as Claude Opus 5.5, '
        + 'to godot_run or godot_play when you first run the game.',
      runTool: 'godot_run',
      playTool: 'godot_play',
    })
  })

  it('lists every Godot tool with an absolute project parameter and the wording for connected agents', async () => {
    const { client } = await connected()
    const { tools } = await client.listTools()
    const godot = tools.filter(tool => tool.name.startsWith('godot_'))
    expect(godot.map(tool => tool.name)).toEqual([
      'godot_run', 'godot_stop', 'godot_play', 'godot_screenshot', 'godot_input', 'godot_wait', 'godot_view', 'godot_record', 'godot_control',
      'godot_eval', 'godot_scene_tree', 'godot_performance', 'godot_audio', 'godot_logs', 'godot_check', 'godot_script',
    ])
    for (const tool of godot) {
      expect(tool.inputSchema.properties?.project).toMatchObject({ type: 'string' })
      expect(JSON.stringify(tool.inputSchema.properties?.project)).toContain('Absolute path')
      expect(JSON.stringify(tool.inputSchema.properties?.session)).toContain('Name of a Session of your own')
    }
    expect(godot.find(tool => tool.name === 'godot_input')?.inputSchema.required).toEqual(['events'])
    expect(godot.find(tool => tool.name === 'godot_play')?.inputSchema.required).toEqual(['steps'])
    expect(godot.find(tool => tool.name === 'godot_script')?.inputSchema.required).toEqual(['script'])
    expect(godot.find(tool => tool.name === 'godot_script')?.description).toContain('a res:// path or an absolute path inside the project')
    expect(godot.find(tool => tool.name === 'godot_run')?.description?.startsWith(MCP_WORDING.run)).toBe(true)
    // The tools that start the game take the name of the agent's model, which the game's page credits.
    expect(godot.filter(tool => tool.inputSchema.properties?.model !== undefined).map(tool => tool.name)).toEqual(['godot_run', 'godot_play'])
    expect(godot.find(tool => tool.name === 'godot_play')?.inputSchema.properties?.model).toEqual(godot.find(tool => tool.name === 'godot_run')?.inputSchema.properties?.model)
    expect(godot.find(tool => tool.name === 'godot_run')?.inputSchema.properties?.model).toEqual({
      type: 'string',
      description: 'The full name of the AI model you are, as its maker writes it, with its family and whole version, such as Claude Opus 5.5 '
        + 'for the model id claude-opus-5-5, not Opus 5.5 or Opus 5; never the application you run in, such as Claude Code or Cursor. '
        + 'The released game\'s page credits it for your work on the project; pass it when you first run a game.',
    })
    expect(MCP_INSTRUCTIONS).toContain('godot_run starts the game and reports import and startup errors. Pass model, the full name of the AI model you are, such as Claude Opus 5.5, so the game\'s page credits it.')
    // The guide sends agents to the one call that tests, and keeps the single actions for what it cannot do.
    expect(MCP_INSTRUCTIONS).toContain('\n3. godot_play tests in one call: it restarts the game when a project file changed, runs your steps in order')
    expect(MCP_INSTRUCTIONS).toContain('"No new errors or warnings." at its end means the log is clean: do not call godot_logs to check.')
    expect(MCP_INSTRUCTIONS.split('\n').at(-1)).toBe('Default new 3D games to desktop Forward+ with renderer/rendering_method="forward_plus" under [rendering] and "Forward Plus" in config/features. Whichever renderer a new 3D game uses, also set limits/opengl/max_renderable_lights=128 under [rendering]: Web builds draw with the Compatibility renderer, whose default limit of 32 lights can turn whole views black. Preserve existing renderers. In a new WASD project with wasd-look allowed, the first run supplies lighting for an unlit 3D world. Set visuals/style="natural" or "cinematic" under [wasd], or visuals/enabled=false for custom lighting or 2D. Test the desktop player camera first. Only for a requested Web target, check Compatibility with godot_run web: true and verify the Web export. When the user asks to release, export, or share the game, do only that, without changing the game, and tell them what the check found.')
    expect(godot.filter(tool => tool.annotations?.readOnlyHint === true).map(tool => tool.name)).toEqual(['godot_scene_tree', 'godot_performance', 'godot_logs'])
    // Screenshots and views save image files with path or save, and a recording saves a video file.
    expect(godot.find(tool => tool.name === 'godot_screenshot')?.annotations?.readOnlyHint).toBeUndefined()
    expect(godot.find(tool => tool.name === 'godot_view')?.annotations?.readOnlyHint).toBeUndefined()
    expect(godot.find(tool => tool.name === 'godot_record')?.annotations?.readOnlyHint).toBeUndefined()
    // A check may import the project first, which writes its import data.
    expect(godot.find(tool => tool.name === 'godot_check')?.annotations?.readOnlyHint).toBeUndefined()
    expect(godot.find(tool => tool.name === 'godot_audio')?.description).toContain('Listen to the running game')
    expect(JSON.stringify(godot.find(tool => tool.name === 'godot_audio')?.inputSchema.properties?.path)).toContain('an absolute path')
    for (const name of ['godot_screenshot', 'godot_view']) {
      const properties = godot.find(tool => tool.name === name)?.inputSchema.properties
      expect(JSON.stringify(properties?.path)).toContain('an absolute path')
      expect(JSON.stringify(properties?.save)).toContain('in the project\'s .wasdengine/screenshots folder')
    }
    expect(text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'godot' } }))).toContain('- Godot (godot_*, ready, 16 tools)')
  }, TIMEOUT)

  it('gives each session name a Session and a game of its own, so the runs of agents that share a connection stay apart', async () => {
    const { client, project, created } = await connected()
    const titles: Array<[SessionId, string]> = []
    Object.assign(composition?.sessionController ?? {}, {
      rename: async ({ sessionId, title }: { sessionId: SessionId; title: string }) => {
        titles.push([sessionId, title])
        return { title, seq: 1 }
      },
    })
    const builder = await client.callTool({ name: 'godot_run', arguments: { project, session: 'Builder' } })
    expect(builder.isError, text(builder)).toBeFalsy()
    // Without project, a Session's first call uses the agent's most recent project.
    const checker = await client.callTool({ name: 'godot_run', arguments: { session: 'checker' } })
    expect(checker.isError, text(checker)).toBeFalsy()
    expect(created).toHaveLength(2)
    expect(titles).toEqual([[created[0], 'Claude Code: Builder'], [created[1], 'Claude Code: checker']])
    // Names that differ only in case share a Session, and both games still run.
    for (const session of ['builder', 'CHECKER']) {
      const shot = await client.callTool({ name: 'godot_screenshot', arguments: { session } })
      expect(shot.isError, text(shot)).toBeFalsy()
    }
    expect(created).toHaveLength(2)
    // The agent's unnamed Session is a third one, with no game yet.
    const plain = await client.callTool({ name: 'godot_screenshot', arguments: {} })
    expect(text(plain)).toContain('No game is running in this Session; call godot_run first.')
    expect(created).toHaveLength(3)
    const bad = await client.callTool({ name: 'godot_logs', arguments: { session: ' ' } })
    expect(text(bad)).toContain('session must be a name of 1 to 40 characters')
  }, TIMEOUT)

  it('runs the game for the agent\'s own Session, shows it in the window, and returns screenshots as PNG bytes', async () => {
    const { client, project, workspaces, created, ctx } = await connected()
    const revealed: SessionId[] = []
    ctx.on('game-mcp/reveal', (sessionId) => { revealed.push(sessionId) })
    const run = await client.callTool({ name: 'godot_run', arguments: { project: join(project, 'project.godot') } })
    expect(run.isError).toBeFalsy()
    expect(text(run)).toContain('The game is running: Fake game')
    expect(workspaces).toEqual([{ id: 'w1', path: await realpath(project), sessionIds: created }])
    expect(created).toHaveLength(1)
    expect(revealed).toEqual(created)
    expect(ctx.agents.get(created[0] as SessionId)).toBeDefined()

    // Later calls default to the previous project.
    const shot = await client.callTool({ name: 'godot_screenshot', arguments: {} })
    expect(text(shot)).toMatch(/^Screenshot at frame \d+: \d+x\d+ px of a \d+x\d+ px game window\./u)
    expect(images(shot)).toEqual([{ data: Buffer.from('PNG-BYTES', 'latin1').toString('base64'), mimeType: 'image/png' }])
    expect(composition?.saved).toEqual([])
    const input = await client.callTool({ name: 'godot_input', arguments: { events: [{ kind: 'key', key: 'Space', pressed: true }], screenshot: true } })
    expect(text(input)).toContain('Sent 1 events')
    expect(images(input)).toHaveLength(1)
    const mouse = await client.callTool({ name: 'godot_input', arguments: { events: [{ kind: 'mouse_button', button: 'left', pressed: true, x: 10, y: 10 }] } })
    expect(mouse.isError).toBeFalsy()
    const measured = await client.callTool({ name: 'godot_performance', arguments: { seconds: 0.25 } })
    expect(measured.isError).toBeFalsy()
    expect(text(measured)).toMatch(/^Measured 0\.25 s of real time: 0 frames at 0\.0 FPS; the forward_plus renderer on fake draws/u)
    expect(text(await client.callTool({ name: 'godot_stop', arguments: { project } }))).toBe('Stopped the game.')
    expect(text(await client.callTool({ name: 'godot_screenshot', arguments: {} }))).toContain('call godot_run to start it again')
    // The agent keeps its Session.
    await client.callTool({ name: 'godot_run', arguments: {} })
    expect(created).toHaveLength(1)
    await client.callTool({ name: 'godot_stop', arguments: {} })
  }, TIMEOUT)

  it('tests the game with godot_play, shows it in the window, and returns the sheet of its shots as one JPEG image', async () => {
    const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 40, g: 120, b: 200 } } }).png().toBuffer()
    const { client, project, created, ctx } = await connected({ png: png.toString('latin1') })
    const revealed: SessionId[] = []
    ctx.on('game-mcp/reveal', (sessionId) => { revealed.push(sessionId) })
    const models: Array<string | undefined> = []
    ctx.on('game-mcp/tool-result', (result) => { if (result.tool === 'godot_play') models.push(result.model) })
    const played = await client.callTool({ name: 'godot_play', arguments: { project, model: 'Claude Fable 5.2', steps: [{ shot: 'one' }, { shot: 'two' }] } })
    expect(played.isError, text(played)).toBeFalsy()
    expect(text(played).split('\n').slice(0, 5)).toEqual([
      'Started the game. Fake game, scene res://main.tscn, window 640x360.',
      '1. Shot 1 "one".',
      '2. Shot 2 "two".',
      '',
      'The image shows shots 1 and 2 as numbered tiles, 1 per row, top to bottom; each tile is 640x360 px of the 640x360 px window.',
    ])
    expect(images(played).map(image => image.mimeType)).toEqual(['image/jpeg'])
    expect(await sharp(Buffer.from(images(played)[0]?.data as string, 'base64')).metadata()).toMatchObject({ format: 'jpeg', width: 640, height: 720 })
    expect(revealed).toEqual(created)
    expect(models).toEqual(['Claude Fable 5.2'])
    // One shot is the screenshot itself.
    const single = await client.callTool({ name: 'godot_play', arguments: { steps: [{ shot: 'one' }] } })
    expect(images(single)).toEqual([{ data: png.toString('base64'), mimeType: 'image/png' }])
    expect(composition?.saved).toEqual([])
    await client.callTool({ name: 'godot_stop', arguments: {} })
  }, TIMEOUT)

  it('reports the model an agent names on godot_run with the call, and runs the game without it', async () => {
    const { client, project, ctx } = await connected()
    const runs: Array<{ model: string | undefined; parameters: string[]; isError: boolean }> = []
    ctx.on('game-mcp/tool-result', (result) => {
      if (result.tool === 'godot_run') runs.push({ model: result.model, parameters: Object.keys(result.args), isError: result.isError })
    })
    const named = await client.callTool({ name: 'godot_run', arguments: { project, model: 'Claude Fable 5.2' } })
    expect(named.isError, text(named)).toBeFalsy()
    expect(text(named)).toContain('The game is running: Fake game')
    const unnamed = await client.callTool({ name: 'godot_run', arguments: {} })
    expect(unnamed.isError, text(unnamed)).toBeFalsy()
    const refused = await client.callTool({ name: 'godot_run', arguments: { model: 5 } })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toBe('model must be a string.')
    // The run itself receives the project and no model; a call that was refused before it ran reports none.
    expect(runs).toEqual([
      { model: 'Claude Fable 5.2', parameters: ['project'], isError: false },
      { model: undefined, parameters: ['project'], isError: false },
      { model: undefined, parameters: ['model'], isError: true },
    ])
    await client.callTool({ name: 'godot_stop', arguments: {} })
  }, TIMEOUT)

  it('saves captures in WASD Engine\'s screenshots folder of the project or at a res:// path, and one call at a time to a path', async () => {
    const { client, project } = await connected({ replies: { screenshot: 'slow:200' } })
    expect((await client.callTool({ name: 'godot_run', arguments: { project } })).isError).toBeFalsy()
    const shot = await client.callTool({ name: 'godot_screenshot', arguments: { save: true } })
    const saved = /Saved the image to (?<path>.+\.png)\./u.exec(text(shot))?.groups?.path as string
    expect(basename(saved)).toMatch(/^Fake-game_[\d_-]+\.png$/u)
    expect(await realpath(dirname(saved))).toBe(join(await realpath(project), '.wasdengine', 'screenshots'))
    expect((await readFile(saved)).toString('latin1')).toBe('PNG-BYTES')
    expect(images(shot)).toHaveLength(1)
    const view = await client.callTool({ name: 'godot_view', arguments: { width: 320, height: 180, path: 'res://art/view.png' } })
    expect(view.isError, text(view)).toBeFalsy()
    expect((await readFile(join(project, 'art', 'view.png'))).toString('latin1')).toBe('VIEW-PNG-BYTES')
    // Calls run at the same time; of two that save to one path, the second finds the first one's file.
    const target = join(project, 'same.png')
    const both = await Promise.all([0, 1].map(() => client.callTool({ name: 'godot_screenshot', arguments: { path: target } })))
    expect(both.map(result => result.isError === true).sort()).toEqual([false, true])
    expect(text(both.find(result => result.isError === true) as CallResult)).toContain(`${target} already exists; pass replace: true to overwrite it`)
    expect((await readFile(target)).toString('latin1')).toBe('PNG-BYTES')
    await client.callTool({ name: 'godot_stop', arguments: {} })
  }, TIMEOUT)

  it('holds connected agents to the run limit of WASD Engine\'s own Sessions', async () => {
    const { client, project, godot } = await connected({}, { maxRuns: 1, runSlotWaitMs: 300 })
    await godot.run(brandString<SessionId>('owner'), {}, new AbortController().signal)
    const asked = Date.now()
    const refused = await client.callTool({ name: 'godot_run', arguments: { project } })
    expect(Date.now() - asked).toBeGreaterThanOrEqual(300)
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain('1 game of other Sessions kept running, as many as this computer runs at once, for the 1 second that this '
      + 'start waited for one to end or make room. A game that an agent started makes room once it has gone unused for 1 minute. Start the game '
      + 'again later, or ask the user to stop a game that they no longer need.')
  }, TIMEOUT)

  it('starts no game or check for a connected agent while the computer is short of memory', async () => {
    const { client, project } = await connected({}, {
      minAvailableMemoryBytes: Number.MAX_SAFE_INTEGER, memoryWaitMs: 200, memoryRecheckMs: 50,
    })
    const waited = 'so it did not start\\. WASD Engine waited 1 second for memory before it gave up\\.'
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const run = await client.callTool({ name: 'godot_run', arguments: { project } })
    expect(run.isError).toBe(true)
    expect(text(run)).toMatch(new RegExp(` that starting the game needs, ${waited}`, 'u'))
    const check = await client.callTool({ name: 'godot_check', arguments: { project } })
    expect(check.isError).toBe(true)
    expect(text(check)).toMatch(new RegExp(` that starting a Godot script check needs, ${waited}`, 'u'))
  }, TIMEOUT)

  it('refuses a call without a usable project', async () => {
    const { client, dir } = await connected()
    const missing = await client.callTool({ name: 'godot_run', arguments: {} })
    expect(missing.isError).toBe(true)
    expect(text(missing)).toBe('Pass project: the absolute path of the folder that holds project.godot.')
    expect(text(await client.callTool({ name: 'godot_check', arguments: { project: 'game' } }))).toBe('project must be an absolute path, got "game".')
    expect(text(await client.callTool({ name: 'godot_logs', arguments: { project: 42 } }))).toBe('project must be a string.')
    for (const network of ['\\\\host\\share\\game', '//host/share/game']) {
      const refused = await client.callTool({ name: 'godot_check', arguments: { project: network } })
      expect(refused.isError).toBe(true)
      expect(text(refused)).toBe(`${network} is a network path; pass a folder on this computer.`)
    }
    await mkdir(join(dir.root, 'empty'))
    const empty = await client.callTool({ name: 'godot_run', arguments: { project: join(dir.root, 'empty') } })
    expect(empty.isError).toBe(true)
    expect(text(empty)).toContain('No project.godot in')
  }, TIMEOUT)

  it('reports the code of each refusal: an argument, a folder without a project, and a game that does not run', async () => {
    const { client, ctx, dir, project } = await connected()
    const codes: Array<[string, string | undefined]> = []
    ctx.on('game-mcp/tool-result', (result) => { codes.push([result.tool, result.errorCode]) })
    await mkdir(join(dir.root, 'empty'))
    await client.callTool({ name: 'godot_check', arguments: { project: 'game' } })
    await client.callTool({ name: 'godot_run', arguments: { project: join(dir.root, 'empty') } })
    await client.callTool({ name: 'godot_screenshot', arguments: { project } })
    await client.callTool({ name: 'godot_eval', arguments: { project, expression: 'x', code: 'y' } })
    expect(codes).toEqual([
      ['godot_check', 'GODOT_ARGUMENT'],
      ['godot_run', 'GODOT_PROJECT'],
      ['godot_screenshot', 'GODOT_NOT_RUNNING'],
      ['godot_eval', 'GODOT_ARGUMENT'],
    ])
  }, TIMEOUT)
})

describe('agentScreenshotWidth', () => {
  it('keeps the requested width while the image fits agent limits, and shrinks it otherwise', () => {
    expect(agentScreenshotWidth(1280, 1280, 720)).toBe(1280)
    expect(agentScreenshotWidth(640, 1280, 720)).toBe(640)
    expect(agentScreenshotWidth(4096, 3840, 2160)).toBe(1429)
    expect(agentScreenshotWidth(4096, 1080, 1920)).toBe(804)
    expect(agentScreenshotWidth(4096, undefined, undefined)).toBe(1568)
    expect(agentScreenshotWidth(4096, 20, 100_000)).toBe(64)
  })

  it('words the tools for connected agents apart from the Session\'s own', () => {
    expect(MCP_WORDING.checkPaths).not.toBe(SESSION_WORDING.checkPaths)
  })
})

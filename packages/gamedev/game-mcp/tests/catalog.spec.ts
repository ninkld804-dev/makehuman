/** The catalog lists the providers' tools under their prefixes, searches them, writes the instructions, and runs calls. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { describe, expect, it, vi } from 'vitest'
import { CALL_TOOL, CREATE_PROJECT_TOOL, GameToolCatalog, SEARCH_TOOL } from '../src/catalog.ts'
import type { GameMcpCall, GameMcpProvider, GameMcpProviderStatus, GameMcpTool, GameMcpToolResult } from '../src/provider.ts'
import { MAIN_ENGINE, OTHER_ENGINE } from './engines.ts'

function echoDefinition(name = 'echo'): ToolDefinition {
  return defineTool({
    name,
    description: 'Echo the text back. Use it to check the connection.',
    parameters: { text: { type: 'string', required: true, description: 'Text to echo.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { echoed: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: `echo: ${value.echoed}` }],
    },
    execute: async args => ({ echoed: args.text }),
  })
}

const failing = defineTool({
  name: 'fail',
  description: 'Always fails.',
  parameters: {},
  output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] },
  execute: async () => { throw new Error('the tool failed on purpose') },
})

function provider(id: string, tools: readonly GameMcpTool[], status: GameMcpProviderStatus | Error = { state: 'ready' }, instructions?: string): GameMcpProvider {
  return {
    id,
    title: id.toUpperCase(),
    description: `The ${id} tools.`,
    ...instructions === undefined ? {} : { instructions },
    tools: () => tools,
    status: () => status instanceof Error ? Promise.reject(status) : Promise.resolve(status),
  }
}

function call(overrides: Partial<GameMcpCall> = {}): GameMcpCall {
  return {
    client: { id: 'claude-code', title: 'Claude Code' },
    signal: new AbortController().signal,
    session: () => Promise.reject(new Error('no Session in this spec')),
    reveal: () => {},
    ...overrides,
  }
}

describe('GameToolCatalog.tools', () => {
  it('keeps provider tools whose names carry the provider prefix, once each, and warns about the rest', () => {
    const warn = vi.fn<(message: string) => void>()
    const catalog = new GameToolCatalog(() => [
      provider('alpha', [
        { name: 'alpha_echo', definition: echoDefinition() },
        { name: 'beta_echo', definition: echoDefinition() },
        { name: 'alpha_echo', definition: echoDefinition() },
        { name: 'alpha_bad name', definition: echoDefinition() },
      ]),
      // The server's own tool names stay the server's.
      provider('create', [{ name: CREATE_PROJECT_TOOL, definition: echoDefinition() }]),
    ], warn)
    expect(catalog.tools().map(entry => entry.tool.name)).toEqual(['alpha_echo'])
    expect(warn).toHaveBeenCalledTimes(4)
  })

  it('lists the search, call, and create tools first, then each tool with its title, schema, and read-only hint', () => {
    const catalog = new GameToolCatalog(() => [
      provider('alpha', [{ name: 'alpha_echo', definition: echoDefinition(), readOnly: true, description: 'Echo for agents.' }]),
    ], () => {})
    const [search, callTool, create, echo] = catalog.listing()
    expect(search).toMatchObject({ name: SEARCH_TOOL, annotations: { readOnlyHint: true } })
    // The description says what each of the three kinds of search returns, so an agent picks the one it needs.
    expect(search?.description).toBe('Search WASD Engine\'s game development tools (ALPHA) by keyword. Lists the matching tools with their plugin, '
      + 'description, and parameters, and whether each plugin is ready. Without a query or plugin, returns the server\'s instructions and every tool\'s name; '
      + 'with plugin and no query, returns that plugin\'s guide, which says how to get good results from its tools, and what each of its '
      + 'tools does.')
    expect(search?.inputSchema).toMatchObject({
      properties: { plugin: { enum: ['alpha'], description: 'Only the tools of this plugin; without query, with its guide.' } },
    })
    expect(callTool).toMatchObject({ name: CALL_TOOL, inputSchema: { required: ['name'] } })
    expect(create).toMatchObject({ name: CREATE_PROJECT_TOOL, title: 'Create game project', inputSchema: { required: ['name'] } })
    // The Blender, GIMP, and SuperCollider tools take project only with session, so the description sends the path to no
    // tool's project; the call's result says how the game tools take it.
    expect(create?.description).toBe('Create a new game project in WASD Engine: a new folder for the game, which WASD Engine lists among the user\'s '
      + 'game projects. Returns the folder\'s absolute path, where you make the game.')
    expect(Object.keys(create?.inputSchema.properties ?? {})).toEqual(['name', 'location', 'model'])
    expect(create?.inputSchema.properties).toMatchObject({
      name: {
        description: 'Name of the game project, which names its folder and its entry in WASD Engine: one folder name with a visible character, '
          + 'without / \\ : * ? " < > |, control characters, or a trailing period, and neither .git nor a device name that Windows reserves, '
          + 'such as CON or COM1.',
      },
      // The agent names the model it is where it starts a game, so the game's page can credit it.
      model: {
        type: 'string',
        description: 'The full name of the AI model you are, as its maker writes it, with its family and whole version, such as Claude Opus 5.5 '
          + 'for the model id claude-opus-5-5, not Opus 5.5 or Opus 5; never the application you run in, such as Claude Code or Cursor. '
          + 'The released game\'s page credits it for your work on the project.',
      },
    })
    expect(create?.annotations).toBeUndefined()
    expect(echo).toEqual({
      name: 'alpha_echo',
      title: 'ALPHA: echo',
      description: 'Echo for agents.',
      inputSchema: echoDefinition().parameters,
      annotations: { readOnlyHint: true },
    })
  })
})

describe('GameToolCatalog.instructions', () => {
  const PURPOSE = 'WASD Engine is the game development app open on this computer, and this server gives you its game tools, which run here '
    + 'with the user\'s permissions. They raise the quality of the user\'s game beyond what code alone can make: real 3D models, art, sound, '
    + 'tested add-ons, and a game you run and look at. Use them by default: skip one that fits the work only when it cannot do what the game '
    + 'needs or would make it worse, never to save time, and tell the user why.'

  // Each message an agent sends re-reads its whole context, so it reads only the guides of the tools it calls itself; every
  // helper it starts, also later ones, runs at high effort.
  const WORKING = 'Each message you send re-reads all you have read: read only what you need, and send a step\'s tool calls together. '
    + 'Read a plugin\'s guide, from search_game_tools with plugin set to its id, before you use its tools yourself, not for a helper\'s '
    + 'work. call_game_tool calls a tool your tool list lacks. Start every helper agent at high effort.'

  // Helpers start in one message, in the background where the agent's tool can, helpers write the code beside the assets, a
  // helper remakes a model from its script, and an agent given a batch makes it once.
  const steps = (setup: string): string => [
    'A new game takes three steps, under an hour with helpers:',
    `1. Plan, 5 minutes: create the project with create_game_project unless you have its folder, ${setup}and write a plan file: the look, `
    + 'the rules all assets share, a line for each model (with its parts and empties), image, and sound with its path, size, and look, and '
    + 'the code\'s files with the names they share.',
    '2. Make, 25 minutes: start all helper agents in one message, in the background if your agent tool can; helpers write the code too. '
    + 'A batch is 15 minutes of work: about 8 models, '
    + '4 characters, 45 images, all the sounds, or 2,000 lines of code. A brief names the plan file and the batch. '
    + 'Code shows a stand-in until a planned file exists. Without helpers, make the batches yourself, code first.',
    '3. Finish, 20 minutes: run the game with every asset in it, play each feature the user asked for, fix what looks, plays, or sounds '
    + 'wrong (a helper remakes a model from its script), review its graphics once, log it, and stop. Tell the user what you built, the '
    + 'tools and add-ons you used, and what is left.',
    'Given a batch by another agent, make only that: read the plan and the guides of the tools you call, make each asset once, check the '
    + 'batch in one image or list, fix what is clearly wrong, start no helpers, and reply in at most 10 lines.',
  ].join('\n')

  const END = 'These are the whole instructions.'

  it('writes the overview: why to use the tools, what to read and send, the three steps of a new game, what each provider adds by its id, and that the instructions end there', () => {
    const catalog = new GameToolCatalog(() => [provider('alpha', [], { state: 'ready' }, 'Use alpha_echo first.'), provider('beta', [])], () => {})
    expect(catalog.overview()).toBe([
      PURPOSE,
      WORKING,
      steps(''),
      'What each plugin adds, by the id that starts its tools\' names:\n- alpha: The alpha tools.\n- beta: The beta tools.',
      END,
    ].join('\n\n'))
    // Codex weighs the first 512 characters on their own.
    expect(PURPOSE.length).toBeLessThanOrEqual(512)
    expect(catalog.overview().split('\n\n')[0]).toBe(PURPOSE)
  })

  it('has the plan step set up the new project for each game engine that is offered, the one for most games first', () => {
    const planned = (...offered: GameMcpProvider[]): string | undefined => new GameToolCatalog(() => offered, () => {}).overview().split('\n\n')[2]
    expect(planned(provider('alpha', []), MAIN_ENGINE)).toBe(steps('write main.project, install the add-ons that fit, '))
    expect(planned(OTHER_ENGINE, provider('alpha', []))).toBe(steps('fill it with other_project, '))
    // The order of the registrations, which switching an engine off and on changes, does not decide which comes first.
    for (const offered of [[MAIN_ENGINE, OTHER_ENGINE], [OTHER_ENGINE, MAIN_ENGINE]]) {
      expect(planned(...offered)).toBe(steps('write main.project, install the add-ons that fit, or for Other fill it with other_project, '))
    }
  })

  it('sends the overview alone as the instructions, without any provider\'s guide', () => {
    const catalog = new GameToolCatalog(() => [provider('alpha', [], { state: 'ready' }, 'Use alpha_echo first.'), provider('beta', [])], () => {})
    // An agent that sees its instructions cut short reads everything else it finds, so they end with the overview's last line.
    expect(catalog.instructions()).toBe(catalog.overview())
    expect(catalog.instructions()).not.toContain('Use alpha_echo first.')
    expect(catalog.instructions().endsWith(`\n\n${END}`)).toBe(true)
  })

  it('says when no provider offers tools', () => {
    const catalog = new GameToolCatalog(() => [], () => {})
    expect(catalog.overview()).toBe([PURPOSE, WORKING, steps(''), 'No plugin offers tools right now.', END].join('\n\n'))
    expect(catalog.instructions()).toBe(catalog.overview())
  })
})

describe('GameToolCatalog.search', () => {
  const catalog = new GameToolCatalog(() => [
    provider('alpha', [{ name: 'alpha_echo', definition: echoDefinition() }, { name: 'alpha_fail', definition: failing }], { state: 'ready' }, 'Use alpha_echo first.'),
    provider('beta', [{ name: 'beta_fail', definition: failing }], { state: 'unavailable', message: 'Install Beta.' }),
    provider('gamma', [], new Error('status read failed')),
  ], () => {})

  it('returns the overview, then each plugin\'s readiness and tool names, without a query or a plugin', async () => {
    // An agent whose client shows no server instructions reads them here; the names cost far less than a sentence for each tool.
    expect(await catalog.search('', undefined, new AbortController().signal)).toBe([
      catalog.overview(),
      'Tools, by plugin, with whether the plugin is ready:\n'
      + '- alpha (ready): alpha_echo, alpha_fail\n'
      + '- beta (unavailable: Install Beta.): beta_fail\n'
      + '- gamma (unavailable: status read failed): none right now',
      'Set plugin to read a plugin\'s guide and what each of its tools does, or search with a query to see tools\' parameters.',
    ].join('\n\n'))
  })

  it('describes in its overview the plugins whose tools it lists, when the offered plugins change while it reads their readiness', async () => {
    let offered = ['alpha', 'beta']
    const changing = new GameToolCatalog(() => offered.map(id => ({
      ...provider(id, [{ name: `${id}_echo`, definition: echoDefinition() }]),
      status: () => {
        // A registration ends while the search awaits the readiness reports.
        offered = ['alpha']
        return Promise.resolve({ state: 'ready' as const })
      },
    })), () => {})
    const text = await changing.search('', undefined, new AbortController().signal)
    expect(text).toContain('- alpha: The alpha tools.\n- beta: The beta tools.')
    expect(text).toContain('- alpha (ready): alpha_echo\n- beta (ready): beta_echo')
  })

  it('leaves the tools\' first sentences, the guides, and a second copy of the plugins\' descriptions out of a search without a query or a plugin', async () => {
    const text = await catalog.search('', undefined, new AbortController().signal)
    expect(text).not.toContain('Echo the text back.')
    expect(text).not.toContain('Always fails.')
    expect(text).not.toContain('Use alpha_echo first.')
    expect(text).not.toContain('guide (')
    expect(text.split('The alpha tools.')).toHaveLength(2)
    // A query of no letters or digits has no words to look for, so it reads as no query.
    expect(await catalog.search(' ?! ', undefined, new AbortController().signal)).toBe(text)
  })

  it('lists the matching tools with their parameters, best match first, under every plugin\'s readiness and description', async () => {
    const text = await catalog.search('echo text', undefined, new AbortController().signal)
    expect(text.startsWith('Plugins:\n- ALPHA (alpha_*, ready, 2 tools): The alpha tools.\n'
      + '- BETA (beta_*, unavailable, 1 tools): The beta tools. Install Beta.\n'
      + '- GAMMA (gamma_*, unavailable, 0 tools): The gamma tools. status read failed\n\n'
      + 'Tools matching "echo text":\n\n')).toBe(true)
    expect(text).toContain('alpha_echo (ALPHA): Echo the text back. Use it to check the connection.\n  - text (string, required): Text to echo.')
    expect(text).not.toContain('beta_fail (BETA)')
    expect(text).not.toContain('These are the whole instructions.')
  })

  it('returns a plugin\'s guide with its tools when the search names the plugin and no words', async () => {
    const guided = new GameToolCatalog(() => [
      provider('alpha', [{ name: 'alpha_echo', definition: echoDefinition() }], { state: 'ready' }, 'Call echo first, then beta_fail.'),
      provider('beta', [], { state: 'starting', message: 'Beta starts.' }, 'Beta guide text.'),
    ], () => {})
    // The heading asks for the prefix only on the plugin's own tools, which the result lists after the guide, so a guide's full
    // name of another plugin's tool, such as beta_fail, stays as it is.
    expect(await guided.search('', 'alpha', new AbortController().signal)).toBe([
      'Plugins:\n- ALPHA (alpha_*, ready, 1 tools): The alpha tools.',
      'ALPHA guide (where it names one of the tools below without the alpha_ prefix, add the prefix):\n\nCall echo first, then beta_fail.',
      'Tools:\n- alpha_echo: Echo the text back.',
      'Search with a query to see a tool\'s parameters.',
    ].join('\n\n'))
    expect(await guided.search('', 'beta', new AbortController().signal)).toBe([
      'Plugins:\n- BETA (beta_*, starting, 0 tools): The beta tools. Beta starts.',
      'BETA guide (where it names one of the tools below without the beta_ prefix, add the prefix):\n\nBeta guide text.',
      'Tools: none right now.',
      'Search with a query to see a tool\'s parameters.',
    ].join('\n\n'))
    // A query returns the plugin's matching tools with their parameters, without its guide.
    expect(await guided.search('echo', 'alpha', new AbortController().signal)).toBe([
      'Plugins:\n- ALPHA (alpha_*, ready, 1 tools): The alpha tools.',
      'Tools matching "echo":\n\nalpha_echo (ALPHA): Echo the text back. Use it to check the connection.\n  - text (string, required): Text to echo.',
    ].join('\n\n'))
    // A plugin without a guide gets no guide heading.
    expect(await catalog.search('', 'beta', new AbortController().signal)).toBe([
      'Plugins:\n- BETA (beta_*, unavailable, 1 tools): The beta tools. Install Beta.',
      'Tools:\n- beta_fail: Always fails.',
      'Search with a query to see a tool\'s parameters.',
    ].join('\n\n'))
  })

  it('limits the search to one plugin, and says when nothing matches', async () => {
    expect(await catalog.search('', 'beta', new AbortController().signal)).not.toContain('alpha_echo')
    expect(await catalog.search('', 'delta', new AbortController().signal)).toBe('No plugin is named "delta".')
    expect(await catalog.search('nothing-like-this', undefined, new AbortController().signal)).toContain('No tool matches "nothing-like-this"')
    expect(await new GameToolCatalog(() => [], () => {}).search('', undefined, new AbortController().signal)).toBe('WASD Engine offers no game tools right now.')
  })
})

describe('GameToolCatalog.run', () => {
  it('runs the definition with the rendered text, or with the tool\'s own content', async () => {
    const catalog = new GameToolCatalog(() => [], () => {})
    const plain = { provider: provider('alpha', []), tool: { name: 'alpha_echo', definition: echoDefinition() } }
    expect(await catalog.run(plain, { text: 'hi' }, call())).toEqual({ content: [{ type: 'text', text: 'echo: hi' }] })
    const custom = {
      provider: provider('alpha', []),
      tool: { name: 'alpha_echo', definition: echoDefinition(), content: () => [{ type: 'image' as const, data: 'AAAA', mimeType: 'image/png' }] },
    }
    expect(await catalog.run(custom, { text: 'hi' }, call())).toEqual({ content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] })
  })

  it('prepares the call, and runs the definition with the prepared arguments as the prepared Agent', async () => {
    const agent = { id: brandString<SessionId>('session-1') } as Agent
    const execute = vi.fn(async (_args: unknown, exec: { agent?: Agent }) => ({ echoed: exec.agent?.id ?? 'none' }))
    const definition = { ...echoDefinition(), execute } as ToolDefinition
    const catalog = new GameToolCatalog(() => [], () => {})
    const result = await catalog.run({
      provider: provider('alpha', []),
      tool: { name: 'alpha_echo', definition, prepare: async args => ({ args: { text: `${typeof args.text === 'string' ? args.text : ''}!` }, agent }) },
    }, { text: 'hi' }, call())
    expect(result).toEqual({ content: [{ type: 'text', text: 'echo: session-1' }] })
    expect(execute).toHaveBeenCalledWith({ text: 'hi!' }, expect.objectContaining({ name: 'echo', agent, arguments: { text: 'hi!' } }))
  })

  it('turns argument, preparation, and tool failures into error results', async () => {
    const catalog = new GameToolCatalog(() => [], () => {})
    const alpha = provider('alpha', [])
    const invalid = await catalog.run({ provider: alpha, tool: { name: 'alpha_echo', definition: echoDefinition() } }, {}, call())
    const [block] = invalid.content
    expect(invalid).toMatchObject({ isError: true, content: [{ type: 'text' }] })
    expect(invalid.content).toHaveLength(1)
    expect(block?.type === 'text' ? block.text : '').toContain('text')
    expect(await catalog.run({ provider: alpha, tool: { name: 'alpha_echo', definition: echoDefinition(), prepare: () => Promise.reject(new Error('no project')) } }, { text: 'x' }, call()))
      .toEqual({ isError: true, content: [{ type: 'text', text: 'no project' }] })
    expect(await catalog.run({ provider: alpha, tool: { name: 'alpha_fail', definition: failing } }, {}, call()))
      .toEqual({ isError: true, content: [{ type: 'text', text: 'the tool failed on purpose' }] })
  })

  it('sends what a tool adds about its failure after the message, and the message alone when that fails', async () => {
    const catalog = new GameToolCatalog(() => [], () => {})
    const alpha = provider('alpha', [])
    const image = { type: 'image' as const, data: 'AAAA', mimeType: 'image/jpeg' }
    const added = vi.fn((_error: unknown, _args: Record<string, unknown>) => [image, { type: 'text' as const, text: 'x'.repeat(100_005) }])
    const failed = await catalog.run({ provider: alpha, tool: { name: 'alpha_fail', definition: failing, failureContent: added } }, {}, call())
    expect(failed).toMatchObject({ isError: true, content: [{ type: 'text', text: 'the tool failed on purpose' }, image, { type: 'text' }] })
    // Added text is bounded as a result's text is.
    expect(failed.content[2]?.type === 'text' ? failed.content[2].text : '').toContain('[output truncated: 5 more characters]')
    expect(added).toHaveBeenCalledWith(expect.objectContaining({ message: 'the tool failed on purpose' }), {})
    const unavailable = () => Promise.reject(new Error('no screenshot'))
    expect(await catalog.run({ provider: alpha, tool: { name: 'alpha_fail', definition: failing, failureContent: unavailable } }, {}, call()))
      .toEqual({ isError: true, content: [{ type: 'text', text: 'the tool failed on purpose' }] })
    // A failed preparation and a successful call send their own content only.
    const echo = { name: 'alpha_echo', definition: echoDefinition(), failureContent: added }
    expect(await catalog.run({ provider: alpha, tool: { ...echo, prepare: () => Promise.reject(new Error('no project')) } }, { text: 'x' }, call()))
      .toEqual({ isError: true, content: [{ type: 'text', text: 'no project' }] })
    expect(await catalog.run({ provider: alpha, tool: echo }, { text: 'hi' }, call())).toEqual({ content: [{ type: 'text', text: 'echo: hi' }] })
    expect(added).toHaveBeenCalledTimes(1)
  })

  it('reports each finished call with its provider, prepared arguments, Session, named model, and whether it failed', async () => {
    const agent = { id: brandString<SessionId>('session-1') } as Agent
    const finished: GameMcpToolResult[] = []
    const catalog = new GameToolCatalog(() => [], () => {}, (result) => { finished.push(result) })
    const alpha = provider('alpha', [])
    await catalog.run({ provider: alpha, tool: { name: 'alpha_echo', definition: echoDefinition(), prepare: async () => ({ args: { text: 'prepared' }, agent }) } }, { text: 'hi' }, call())
    await catalog.run({
      provider: alpha,
      tool: { name: 'alpha_echo', definition: echoDefinition(), prepare: async () => ({ args: { text: 'named' }, model: 'Claude Fable 5.2' }) },
    }, { text: 'hi', model: 'Claude Fable 5.2' }, call())
    await catalog.run({ provider: alpha, tool: { name: 'alpha_fail', definition: failing } }, {}, call())
    await catalog.run({ provider: alpha, tool: { name: 'alpha_echo', definition: echoDefinition(), prepare: () => Promise.reject(new Error('no project')) } }, { text: 'x' }, call())
    const client = { id: 'claude-code', title: 'Claude Code' }
    expect(finished).toEqual([
      { provider: 'alpha', tool: 'alpha_echo', args: { text: 'prepared' }, client, agent, isError: false, cancelled: false },
      { provider: 'alpha', tool: 'alpha_echo', args: { text: 'named' }, client, model: 'Claude Fable 5.2', isError: false, cancelled: false },
      { provider: 'alpha', tool: 'alpha_fail', args: {}, client, isError: true, cancelled: false, errorMessage: 'the tool failed on purpose' },
      { provider: 'alpha', tool: 'alpha_echo', args: { text: 'x' }, client, isError: true, cancelled: false, errorMessage: 'no project' },
    ])
  })

  it('reports the code and message of a failure and whether the agent cancelled the call', async () => {
    const finished: GameMcpToolResult[] = []
    const catalog = new GameToolCatalog(() => [], () => {}, (result) => { finished.push(result) })
    const alpha = provider('alpha', [])
    const coded = defineTool({
      name: 'coded',
      description: 'Fails with a code.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] },
      execute: async () => { throw new HarnessError('the script raised', 'SCRIPT_ERROR') },
    })
    const waiting = defineTool({
      name: 'waiting',
      description: 'Waits until it is cancelled.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] },
      timeoutMs: 20,
      execute: async (_args, exec) => {
        await new Promise<void>((resolve) => { exec.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        throw new HarnessError('stopped', 'GODOT_NOT_RESPONDING')
      },
    })
    await catalog.run({ provider: alpha, tool: { name: 'alpha_coded', definition: coded } }, {}, call())
    await catalog.run({ provider: alpha, tool: { name: 'alpha_fail', definition: failing } }, {}, call())
    await catalog.run({
      provider: alpha,
      tool: { name: 'alpha_echo', definition: echoDefinition(), prepare: () => Promise.reject(new HarnessError('bad project', 'INVALID_ARGS')) },
    }, { text: 'x' }, call())
    // The tool's time limit is no cancellation; the agent's cancellation is, whatever the tool threw then.
    await catalog.run({ provider: alpha, tool: { name: 'alpha_waiting', definition: waiting } }, {}, call())
    const stopped = new AbortController()
    const running = catalog.run({ provider: alpha, tool: { name: 'alpha_waiting', definition: waiting } }, {}, call({ signal: stopped.signal }))
    stopped.abort(new Error('the agent stopped the call'))
    await running
    const cancelledEarly = new AbortController()
    cancelledEarly.abort(new Error('the agent stopped the call'))
    await catalog.run({ provider: alpha, tool: { name: 'alpha_echo', definition: echoDefinition() } }, { text: 'hi' }, call({ signal: cancelledEarly.signal }))
    const outcomes = finished.map(({ tool, isError, cancelled, errorCode, errorMessage }) => ({
      tool,
      isError,
      cancelled,
      errorCode,
      errorMessage,
    }))
    expect(outcomes).toEqual([
      { tool: 'alpha_coded', isError: true, cancelled: false, errorCode: 'SCRIPT_ERROR', errorMessage: 'the script raised' },
      { tool: 'alpha_fail', isError: true, cancelled: false, errorCode: undefined, errorMessage: 'the tool failed on purpose' },
      { tool: 'alpha_echo', isError: true, cancelled: false, errorCode: 'INVALID_ARGS', errorMessage: 'bad project' },
      // The message of the time limit, not what the tool threw once its execution saw the expiry.
      { tool: 'alpha_waiting', isError: true, cancelled: false, errorCode: 'TOOL_TIMEOUT', errorMessage: 'tool call timed out after 20ms' },
      { tool: 'alpha_waiting', isError: true, cancelled: true, errorCode: 'GODOT_NOT_RESPONDING', errorMessage: 'stopped' },
      // A call that succeeded although its signal aborted is neither failed nor cancelled.
      { tool: 'alpha_echo', isError: false, cancelled: false, errorCode: undefined, errorMessage: undefined },
    ])
  })

  it('ends a call at its tool\'s time limit, as a Session\'s call ends, and tells the agent', async () => {
    const seen: AbortSignal[] = []
    const slow = defineTool({
      name: 'slow',
      description: 'Waits until it is cancelled.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [] },
      timeoutMs: 20,
      execute: async (_args, exec) => {
        seen.push(exec.signal)
        await new Promise<void>((resolve) => { exec.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        throw exec.signal.reason
      },
    })
    const catalog = new GameToolCatalog(() => [], () => {})
    const entry = { provider: provider('alpha', []), tool: { name: 'alpha_slow', definition: slow } }
    expect(await catalog.run(entry, {}, call())).toEqual({ isError: true, content: [{ type: 'text', text: 'tool call timed out after 20ms' }] })
    expect(seen[0]?.aborted).toBe(true)
    // The agent's own cancellation is not a timeout.
    const stopped = new AbortController()
    const running = catalog.run(entry, {}, call({ signal: stopped.signal }))
    stopped.abort(new Error('the agent stopped the call'))
    expect(await running).toEqual({ isError: true, content: [{ type: 'text', text: 'the agent stopped the call' }] })
  })

  it('adds a tool\'s final content to a call that failed or ran out of time after the tool saved its work', async () => {
    const saved = new WeakSet<object>()
    const finalizers: string[] = []
    const saving = (name: string, ending: 'timeout' | 'failure' | 'late failure' | 'none'): ToolDefinition => defineTool({
      name,
      description: 'Saves a file, then may outlast its time limit or fail.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: {} }, render: () => [{ type: 'text', text: 'Saved song.mp3.' }] },
      timeoutMs: 20,
      execute: async (_args, exec) => {
        if (ending !== 'none') saved.add(exec)
        if (ending === 'failure') throw new Error('the file could not be checked')
        if (ending === 'timeout' || ending === 'late failure') {
          await new Promise<void>((resolve) => { exec.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        }
        if (ending === 'late failure') throw exec.signal.reason
        return {}
      },
      finalizeContent: (exec, result) => {
        finalizers.push(result.content.map(block => block.type === 'text' ? block.text : '').join('|'))
        return result.isError && saved.has(exec) ? [...result.content, { type: 'text', text: 'Saved song.mp3.\nCredit: ACE Music, https://acemusic.ai' }] : undefined
      },
    })
    const catalog = new GameToolCatalog(() => [], () => {})
    const run = async (ending: 'timeout' | 'failure' | 'late failure' | 'none'): Promise<unknown> =>
      await catalog.run({ provider: provider('alpha', []), tool: { name: 'alpha_saving', definition: saving('alpha_saving', ending) } }, {}, call())
    expect(await run('timeout')).toEqual({ isError: true, content: [
      { type: 'text', text: 'tool call timed out after 20ms' },
      { type: 'text', text: 'Saved song.mp3.\nCredit: ACE Music, https://acemusic.ai' },
    ] })
    expect(await run('failure')).toEqual({ isError: true, content: [
      { type: 'text', text: 'the file could not be checked' },
      { type: 'text', text: 'Saved song.mp3.\nCredit: ACE Music, https://acemusic.ai' },
    ] })
    // A call that failed because it ran out of time asks for the final content once, of the result the agent gets.
    expect(await run('late failure')).toEqual({ isError: true, content: [
      { type: 'text', text: 'tool call timed out after 20ms' },
      { type: 'text', text: 'Saved song.mp3.\nCredit: ACE Music, https://acemusic.ai' },
    ] })
    // A call that succeeded keeps its own content, and the tool's final content is asked only of failed calls.
    expect(await run('none')).toEqual({ content: [{ type: 'text', text: 'Saved song.mp3.' }] })
    expect(finalizers).toEqual(['tool call timed out after 20ms', 'the file could not be checked', 'tool call timed out after 20ms'])
  })

  it('cuts a very long text and notes the cut', async () => {
    const catalog = new GameToolCatalog(() => [], () => {})
    const result = await catalog.run({ provider: provider('alpha', []), tool: { name: 'alpha_echo', definition: echoDefinition() } }, { text: 'x'.repeat(200_000) }, call())
    const text = (result.content[0] as { text: string }).text
    expect(text.length).toBeLessThan(110_000)
    expect(text).toMatch(/\[output truncated: \d+ more characters\]$/u)
  })

  it('cuts a long text and a long parameter description before an emoji that the cut would split', async () => {
    const tool: GameMcpTool = {
      name: 'alpha_echo',
      definition: defineTool({
        name: 'echo',
        description: 'Echo the text back.',
        parameters: { text: { type: 'string', required: true, description: `${'d'.repeat(158)}🎮 and more` } },
        output: {
          schema: { type: 'object', additionalProperties: false, properties: { echoed: { type: 'string', required: true } } },
          render: (_args, value) => [{ type: 'text', text: value.echoed }],
        },
        execute: async args => ({ echoed: args.text }),
      }),
    }
    const alpha = provider('alpha', [tool])
    const catalog = new GameToolCatalog(() => [alpha], () => {})
    // The emoji's first unit would be the last one kept, so the cut leaves the whole emoji out.
    const result = await catalog.run({ provider: alpha, tool }, { text: `${'x'.repeat(99_999)}🎮y` }, call())
    expect(result.content).toEqual([{ type: 'text', text: `${'x'.repeat(99_999)}\n[output truncated: 3 more characters]` }])
    const search = await catalog.search('echo', undefined, new AbortController().signal)
    expect(search.endsWith(`  - text (string, required): ${'d'.repeat(158)}…`)).toBe(true)
    expect(search.isWellFormed()).toBe(true)
  })
})

describe('GameToolCatalog.owner', () => {
  it('finds the provider of a tool by its server name or by the harness tool that runs it, silently skipping invalid names', () => {
    const warn = vi.fn<(message: string) => void>()
    const catalog = new GameToolCatalog(() => [
      provider('alpha', [
        { name: 'alpha_bad name', definition: echoDefinition('bad_harness_name') },
        { name: 'alpha_echo', definition: echoDefinition('mcp__wasd_alpha__echo') },
      ]),
      provider('beta', [{ name: 'beta_echo', definition: echoDefinition('beta_echo') }]),
    ], warn)
    expect(catalog.owner('alpha_echo')).toEqual({ provider: 'alpha', title: 'ALPHA', tool: 'alpha_echo' })
    expect(catalog.owner('mcp__wasd_alpha__echo')).toEqual({ provider: 'alpha', title: 'ALPHA', tool: 'alpha_echo' })
    expect(catalog.owner('beta_echo')).toEqual({ provider: 'beta', title: 'BETA', tool: 'beta_echo' })
    expect(catalog.owner('bad_harness_name')).toBeUndefined()
    expect(catalog.owner('read')).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
